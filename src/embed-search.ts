import { MarkdownView, TFile, setIcon } from "obsidian";
import type PDFPageEmbedderPlugin from "./main";
import type { PDFPageRenderer } from "./renderer";
import { findPdfPageBlocks, parseBlock } from "./embed-blocks";
import { getPageText } from "./pdf-loader";

/*
 * Ctrl+F in editing mode only searches the note's markdown, so text inside
 * embedded PDF pages can't be found. While Obsidian's search bar is open,
 * this adds a row under it with the matches in embedded pages, and
 * highlights them in the pages' text layers.
 *
 * Reading view needs none of this: its Ctrl+F searches the rendered page,
 * text layers included.
 */

interface EmbedMatch {
	startLine: number;
	endLine: number;
	file: TFile;
	page: number;
	/** Which occurrence on that page this is (0-based). */
	occurrence: number;
}

interface HighlightRegistry {
	set(name: string, highlight: unknown): void;
	delete(name: string): boolean;
}

type HighlightCtor = new (...ranges: Range[]) => unknown;

/** The CSS Highlight API of a window, if this Electron version has it. */
function highlightApi(win: Window): { registry: HighlightRegistry; Highlight: HighlightCtor } | null {
	const w = win as unknown as {
		CSS?: { highlights?: HighlightRegistry };
		Highlight?: HighlightCtor;
	};
	const registry = w.CSS?.highlights;
	return registry && w.Highlight ? { registry, Highlight: w.Highlight } : null;
}

const ALL_MATCHES = "pdf-embed-search";
const CURRENT_MATCH = "pdf-embed-search-current";

/** Case-insensitive pattern where any whitespace in the query matches any (or no) whitespace. */
function queryPattern(query: string): RegExp | null {
	const words = query.trim().split(/\s+/).filter(Boolean);
	if (words.length === 0) return null;
	const escaped = words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
	return new RegExp(escaped.join("\\s*"), "gi");
}

function countMatches(text: string, pattern: RegExp): number {
	return [...text.matchAll(pattern)].length;
}

/** DOM ranges for every match of `pattern` in the text layer's text. */
function findRanges(layer: HTMLElement, pattern: RegExp): Range[] {
	const doc = layer.doc;
	const nodes: Text[] = [];
	const starts: number[] = [];
	let full = "";
	const walker = doc.createTreeWalker(layer, NodeFilter.SHOW_TEXT);
	for (let node = walker.nextNode(); node; node = walker.nextNode()) {
		nodes.push(node as Text);
		starts.push(full.length);
		full += node.textContent ?? "";
	}

	const locate = (index: number, isEnd: boolean): [Text, number] | null => {
		for (let i = nodes.length - 1; i >= 0; i--) {
			// An end offset may sit exactly at the end of the previous node
			if (isEnd ? starts[i] < index : starts[i] <= index) {
				return [nodes[i], index - starts[i]];
			}
		}
		return null;
	};

	const ranges: Range[] = [];
	for (const match of full.matchAll(pattern)) {
		const start = locate(match.index ?? 0, false);
		const end = locate((match.index ?? 0) + match[0].length, true);
		if (!start || !end) continue;
		const range = doc.createRange();
		range.setStart(start[0], start[1]);
		range.setEnd(end[0], end[1]);
		ranges.push(range);
	}
	return ranges;
}

export class EmbedSearch {
	private plugin: PDFPageEmbedderPlugin;
	private view: MarkdownView | null = null;
	private pattern: RegExp | null = null;
	private matches: EmbedMatch[] = [];
	private current = -1;
	private rowEl: HTMLElement | null = null;
	private countEl: HTMLElement | null = null;
	private runId = 0;
	private debounce: number | null = null;
	/** Page text by path, modification time and page number. */
	private textCache = new Map<string, string>();

	constructor(plugin: PDFPageEmbedderPlugin) {
		this.plugin = plugin;
	}

	register() {
		this.plugin.registerDomEvent(document, "input", (event) => this.onInput(event), true);
		// The search bar is detached when it closes; drop our row and highlights then
		this.plugin.registerInterval(
			window.setInterval(() => {
				if (this.rowEl && !this.rowEl.isConnected) this.clear();
			}, 500),
		);
	}

	unload() {
		this.clear();
		this.textCache.clear();
	}

	private onInput(event: Event) {
		const input = event.target;
		if (!(input instanceof HTMLInputElement)) return;
		// Only the "find" box, not "replace"
		if (!input.closest(".document-search")) return;
		const container = input.closest<HTMLElement>(".document-search-container");
		if (!container) return;

		let view: MarkdownView | null = null;
		this.plugin.app.workspace.iterateAllLeaves((leaf) => {
			if (leaf.view instanceof MarkdownView && leaf.view.containerEl.contains(container)) {
				view = leaf.view;
			}
		});
		const found = view as MarkdownView | null;
		// Reading view's own search already covers embedded pages
		if (!found || found.getMode() !== "source") {
			this.clear();
			return;
		}

		if (this.debounce !== null) window.clearTimeout(this.debounce);
		const query = input.value;
		this.debounce = window.setTimeout(() => {
			this.debounce = null;
			void this.run(found, container, query);
		}, 250);
	}

	private async run(view: MarkdownView, container: HTMLElement, query: string) {
		const id = ++this.runId;
		const note = view.file;
		const pattern = queryPattern(query);
		if (!note || !pattern) {
			this.clear();
			return;
		}

		const blocks = findPdfPageBlocks(view.editor.getValue().split("\n"));
		if (blocks.length === 0) {
			this.clear();
			return;
		}

		const matches: EmbedMatch[] = [];
		for (const block of blocks) {
			const parsed = parseBlock(block);
			if (!parsed) continue;
			const file = this.plugin.app.metadataCache.getFirstLinkpathDest(parsed.filename, note.path);
			if (!file || file.extension !== "pdf") continue;
			const text = await this.pageText(file, parsed.page);
			if (id !== this.runId) return;
			const count = countMatches(text, pattern);
			for (let occurrence = 0; occurrence < count; occurrence++) {
				matches.push({
					startLine: block.startLine,
					endLine: block.endLine,
					file,
					page: parsed.page,
					occurrence,
				});
			}
		}
		if (id !== this.runId) return;

		this.view = view;
		this.pattern = pattern;
		this.matches = matches;
		this.current = -1;
		this.showRow(container);
		this.highlight();
	}

	private async pageText(file: TFile, page: number): Promise<string> {
		const key = `${file.path}:${file.stat.mtime}:${page}`;
		const cached = this.textCache.get(key);
		if (cached !== undefined) return cached;
		let text = "";
		try {
			text = await getPageText(this.plugin, file, page);
		} catch {
			// Unreadable page: no matches
		}
		this.textCache.set(key, text);
		return text;
	}

	private showRow(container: HTMLElement) {
		if (!this.rowEl || this.rowEl.parentElement !== container) {
			this.rowEl?.remove();
			this.rowEl = container.createDiv({ cls: "pdf-embed-search-row" });
			const icon = this.rowEl.createSpan({ cls: "pdf-embed-search-icon" });
			setIcon(icon, "file-text");
			this.countEl = this.rowEl.createSpan({ cls: "pdf-embed-search-count" });
			const buttons = this.rowEl.createDiv({ cls: "pdf-embed-search-buttons" });
			this.addButton(buttons, "arrow-up", "Previous match in PDF pages", () => this.step(-1));
			this.addButton(buttons, "arrow-down", "Next match in PDF pages", () => this.step(1));
		}
		this.updateCount();
	}

	private addButton(parent: HTMLElement, icon: string, label: string, onClick: () => void) {
		const button = parent.createDiv({
			cls: "clickable-icon pdf-embed-search-button",
			attr: { "aria-label": label },
		});
		setIcon(button, icon);
		// Keep focus in the search box
		button.addEventListener("mousedown", (event) => event.preventDefault());
		button.addEventListener("click", onClick);
	}

	private updateCount() {
		if (!this.countEl) return;
		const total = this.matches.length;
		if (total === 0) {
			this.countEl.setText("No matches in embedded PDF pages");
		} else if (this.current < 0) {
			this.countEl.setText(`${total} match${total === 1 ? "" : "es"} in embedded PDF pages`);
		} else {
			const m = this.matches[this.current];
			this.countEl.setText(`${this.current + 1} / ${total} in PDF pages · ${m.file.basename}, page ${m.page}`);
		}
		this.rowEl?.toggleClass("mod-no-match", total === 0);
	}

	/** Go to the previous or next match: scroll to its embed and mark it. */
	private step(direction: 1 | -1) {
		const view = this.view;
		const total = this.matches.length;
		if (!view || total === 0) return;
		this.current = (this.current + direction + total) % total;
		this.updateCount();

		const match = this.matches[this.current];
		view.editor.scrollIntoView(
			{ from: { line: match.startLine, ch: 0 }, to: { line: match.endLine, ch: 0 } },
			true,
		);
		// The embed may only render once it's on screen
		void this.waitForRenderer(view, match).then((renderer) => {
			if (renderer && this.matches[this.current] === match) this.highlight(renderer);
		});
	}

	private async waitForRenderer(view: MarkdownView, match: EmbedMatch): Promise<PDFPageRenderer | null> {
		for (let attempt = 0; attempt < 20; attempt++) {
			const renderer = this.rendererFor(view, match);
			if (renderer?.textLayerEl) return renderer;
			await new Promise((resolve) => window.setTimeout(resolve, 100));
		}
		return null;
	}

	private rendererFor(view: MarkdownView, match: EmbedMatch): PDFPageRenderer | null {
		const inView = [...this.plugin.activeRenderers].filter((r) =>
			view.containerEl.contains(r.containerEl),
		);
		return (
			inView.find((r) => r.sourceLine() === match.startLine) ??
			inView.find((r) => r.file === match.file && r.pageNumber === match.page) ??
			null
		);
	}

	/** A text layer finished rendering: highlight matches in it too. */
	onTextLayerReady(renderer: PDFPageRenderer) {
		if (this.view && this.pattern && this.view.containerEl.contains(renderer.containerEl)) {
			this.highlight();
		}
	}

	/**
	 * Highlight all matches in rendered text layers, plus the current one.
	 * Uses the CSS Highlight API, so the text layer's DOM isn't touched.
	 */
	private highlight(scrollTo?: PDFPageRenderer) {
		const view = this.view;
		const pattern = this.pattern;
		if (!view || !pattern) return;
		const api = highlightApi(view.containerEl.win);
		if (!api) return;
		const { registry, Highlight } = api;

		const all: Range[] = [];
		for (const renderer of this.plugin.activeRenderers) {
			if (!renderer.textLayerEl || !view.containerEl.contains(renderer.containerEl)) continue;
			all.push(...findRanges(renderer.textLayerEl, pattern));
		}
		registry.set(ALL_MATCHES, new Highlight(...all));

		const match = this.current >= 0 ? this.matches[this.current] : null;
		const renderer = match ? (scrollTo ?? this.rendererFor(view, match)) : null;
		const range = renderer?.textLayerEl
			? findRanges(renderer.textLayerEl, pattern)[match?.occurrence ?? 0]
			: undefined;
		if (range) {
			registry.set(CURRENT_MATCH, new Highlight(range));
			if (scrollTo) range.startContainer.parentElement?.scrollIntoView({ block: "center" });
		} else {
			registry.delete(CURRENT_MATCH);
		}
	}

	private clear() {
		this.runId++;
		if (this.debounce !== null) window.clearTimeout(this.debounce);
		this.debounce = null;
		const api = highlightApi(this.view?.containerEl.win ?? window);
		api?.registry.delete(ALL_MATCHES);
		api?.registry.delete(CURRENT_MATCH);
		this.rowEl?.remove();
		this.rowEl = null;
		this.countEl = null;
		this.view = null;
		this.pattern = null;
		this.matches = [];
		this.current = -1;
	}
}
