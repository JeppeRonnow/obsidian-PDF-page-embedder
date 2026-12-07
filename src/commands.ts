import {
	App,
	Editor,
	MarkdownFileInfo,
	MarkdownView,
	Notice,
	SuggestModal,
	TFile,
	View,
} from "obsidian";
import { PDFSelectorModal, PageRangeModal, SinglePageModal } from "./modals";
import { generatePageEmbeds, buildSingleEmbed, EmbedOptions } from "./utils";
import { getPageCount } from "./pdf-loader";
import { insertCurrentPdfPage, isPdfView } from "./pdf-view-insert";
import { PagePickerModal } from "./page-picker";
import { ReportExportModal } from "./export/report-modal";
import { findPdfPageBlocks, parseBlock, relinkBlocks } from "./embed-blocks";
import PDFPageEmbedderPlugin from "./main";

/** The note file behind an editor callback. */
function noteOf(ctx: MarkdownView | MarkdownFileInfo): TFile | null {
	return ctx.file ?? null;
}

export function registerCommands(plugin: PDFPageEmbedderPlugin) {
	const app = plugin.app;

	// ---------------------------------------------------------------
	// Inserting embeds
	// ---------------------------------------------------------------

	const insertPages = (
		editor: Editor,
		file: TFile,
		pages: number[],
		options?: EmbedOptions,
	) => {
		editor.replaceSelection(
			generatePageEmbeds(file.name, pages, plugin.settings.useNativeViewer, options),
		);
		new Notice(
			`Inserted ${pages.length} page${pages.length === 1 ? "" : "s"} from ${file.name}`,
		);
	};

	const openPicker = (editor: Editor, file: TFile, single = false) => {
		new PagePickerModal(
			app,
			plugin,
			file,
			(pages, options) => insertPages(editor, file, pages, options),
			single,
		).open();
	};

	plugin.addCommand({
		id: "convert-pdf-to-pages",
		name: "Embed all pages of a PDF",
		editorCallback: (editor: Editor) => {
			new PDFSelectorModal(app, (file) => {
				void (async () => {
					const pageCount = await getPageCount(plugin, file);
					insertPages(
						editor,
						file,
						Array.from({ length: pageCount }, (_, i) => i + 1),
					);
				})();
			}).open();
		},
	});

	plugin.addCommand({
		id: "embed-pdf-page-range",
		name: "Embed PDF pages…",
		editorCallback: (editor: Editor) => {
			new PDFSelectorModal(app, (file) => {
				void (async () => {
					const pageCount = await getPageCount(plugin, file);
					new PageRangeModal(
						app,
						file,
						pageCount,
						(pages) => insertPages(editor, file, pages),
						() => openPicker(editor, file),
					).open();
				})();
			}).open();
		},
	});

	plugin.addCommand({
		id: "embed-pdf-single-page",
		name: "Embed single PDF page",
		editorCallback: (editor: Editor) => {
			new PDFSelectorModal(app, (file) => {
				void (async () => {
					const pageCount = await getPageCount(plugin, file);
					new SinglePageModal(
						app,
						file,
						pageCount,
						(page) => {
							editor.replaceSelection(
								buildSingleEmbed(file.name, page, plugin.settings.useNativeViewer),
							);
							new Notice(`Inserted page ${page} from ${file.name}`);
						},
						() => openPicker(editor, file, true),
					).open();
				})();
			}).open();
		},
	});

	plugin.addCommand({
		id: "embed-pdf-visual-picker",
		name: "Embed PDF pages (visual picker)",
		editorCallback: (editor: Editor) => {
			new PDFSelectorModal(app, (file) => openPicker(editor, file)).open();
		},
	});

	plugin.addCommand({
		id: "insert-current-pdf-page",
		name: "Insert current PDF page into note",
		checkCallback: (checking: boolean) => {
			const view = app.workspace.getActiveViewOfType(View);
			if (!isPdfView(view)) return false;
			if (!checking) void insertCurrentPdfPage(plugin, view);
			return true;
		},
	});

	// ---------------------------------------------------------------
	// Whole-note maintenance
	// ---------------------------------------------------------------

	plugin.addCommand({
		id: "replace-pdf-filename",
		name: "Fix broken PDF links in this note",
		editorCallback: (editor: Editor, ctx) => {
			const note = noteOf(ctx);
			if (!note) return;
			const broken = findBrokenPdfLinks(app, editor.getValue(), note.path);
			if (broken.length === 0) {
				new Notice("No broken PDF links in this note");
				return;
			}
			new BrokenLinkModal(app, broken, (oldName) => {
				new PDFSelectorModal(app, (newFile) => {
					const newLink = app.metadataCache.fileToLinktext(newFile, note.path);
					const count = relinkInNote(editor, oldName, newLink);
					new Notice(
						`Pointed ${count} link${count === 1 ? "" : "s"} from "${oldName}" to "${newLink}"`,
					);
				}).open();
			}).open();
		},
	});

	// ---------------------------------------------------------------
	// Export
	// ---------------------------------------------------------------

	plugin.addCommand({
		id: "export-note-report-pdf",
		name: "Export note as report PDF",
		checkCallback: (checking: boolean) => {
			const file = app.workspace.getActiveFile();
			if (!file || file.extension !== "md") return false;
			if (!checking) new ReportExportModal(plugin, file).open();
			return true;
		},
	});
}

/** PDF names linked from the note (blocks and ![[…]] embeds) that don't resolve to a file. */
function findBrokenPdfLinks(app: App, markdown: string, notePath: string): string[] {
	const names = new Set<string>();
	for (const block of findPdfPageBlocks(markdown.split("\n"))) {
		const parsed = parseBlock(block);
		if (parsed) names.add(parsed.filename);
	}
	for (const match of markdown.matchAll(/!?\[\[([^\]|#]+?\.pdf)(?:[#|][^\]]*)?\]\]/gi)) {
		names.add(match[1].trim());
	}
	return [...names].filter(
		(name) => app.metadataCache.getFirstLinkpathDest(name, notePath) === null,
	);
}

/** Replace a PDF name in blocks and [[…]] links; returns how many were changed. */
function relinkInNote(editor: Editor, oldName: string, newLink: string): number {
	const relinked = relinkBlocks(editor.getValue(), (name) => name === oldName, newLink);
	let count = relinked.count;
	const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const text = relinked.text.replace(
		new RegExp(`(!?\\[\\[)${escaped}((?:[#|][^\\]]*)?\\]\\])`, "g"),
		(_m, open: string, rest: string) => {
			count++;
			return `${open}${newLink}${rest}`;
		},
	);
	if (count > 0) editor.setValue(text);
	return count;
}

/** Choose which broken PDF link to fix. */
class BrokenLinkModal extends SuggestModal<string> {
	names: string[];
	onChoose: (name: string) => void;

	constructor(app: App, names: string[], onChoose: (name: string) => void) {
		super(app);
		this.names = names;
		this.onChoose = onChoose;
		this.setPlaceholder("Which broken PDF link do you want to fix?");
	}

	getSuggestions(query: string): string[] {
		const q = query.toLowerCase();
		return this.names.filter((n) => n.toLowerCase().includes(q));
	}

	renderSuggestion(name: string, el: HTMLElement) {
		el.createEl("div", { text: name });
		el.createEl("small", { text: "Not found in the vault", cls: "pdf-selector-path" });
	}

	onChooseSuggestion(name: string) {
		this.onChoose(name);
	}
}
