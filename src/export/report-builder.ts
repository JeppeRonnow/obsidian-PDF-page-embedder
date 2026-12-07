import { Component, MarkdownRenderer, TFile, finishRenderMath } from "obsidian";
import type PDFPageEmbedderPlugin from "../main";
import type { ReportExportOptions } from "../settings";

/** Title block text, editable in the export dialog. */
export interface ReportMeta {
	title: string;
	author: string;
	date: string;
	abstract: string;
}

interface HeadingEntry {
	el: HTMLElement;
	level: number; // 1-based, relative to the top heading level used in the note
	number: string;
	text: string;
}

const EMBED_TIMEOUT_MS = 30000;
const IMAGE_TIMEOUT_MS = 5000;
const MATH_TIMEOUT_MS = 5000;

export type ProgressFn = (message: string) => void;

/** Resolve after `ms`, so one slow item can't stall the export. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
	return Promise.race([
		promise,
		new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), ms)),
	]);
}

/** Log how long each export step takes (visible in the developer console). */
function logStep(step: string, start: number) {
	console.debug(`[PDF report] ${step}: ${Math.round(performance.now() - start)} ms`);
}
const MM_PER_INCH = 25.4;
const PAGE_MARGIN_MM = 25;

type PrintToPdf = (options: Record<string, unknown>) => Promise<Uint8Array>;

type ElectronWindow = {
	getBackgroundColor?: () => string;
	setBackgroundColor?: (color: string) => void;
};

/** Electron's remote module, or null if this Obsidian doesn't expose it. */
function getRemote(): {
	getCurrentWebContents?: () => { printToPDF?: PrintToPdf };
	getCurrentWindow?: () => ElectronWindow;
} | null {
	const req = (window as unknown as { require?: (m: string) => unknown }).require;
	if (!req) return null;
	try {
		const electron = req("electron") as { remote?: ReturnType<typeof getRemote> };
		return electron.remote ?? null;
	} catch {
		return null;
	}
}

/** Electron's printToPDF for Obsidian's own window, or null if unavailable. */
function getPrintToPdf(): PrintToPdf | null {
	const contents = getRemote()?.getCurrentWebContents?.();
	if (!contents?.printToPDF) return null;
	return contents.printToPDF.bind(contents) as PrintToPdf;
}

/**
 * Chromium paints the window's own background colour (dark in a dark theme)
 * behind every printed page, including the margins. Switch it to white for
 * the print and return a function that restores it.
 */
function whitenWindowBackground(): () => void {
	try {
		const win = getRemote()?.getCurrentWindow?.();
		const previous = win?.getBackgroundColor?.();
		if (!win?.setBackgroundColor || !previous) return () => {};
		win.setBackgroundColor("#FFFFFF");
		return () => {
			try {
				win.setBackgroundColor?.(previous);
			} catch {
				// Window may be closing
			}
		};
	} catch {
		return () => {};
	}
}

/** Strip YAML frontmatter and turn native PDF page embeds into pdf-page blocks. */
function prepareMarkdown(markdown: string): string {
	const withoutFrontmatter = markdown.replace(/^---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/, "");
	return convertLatexPageBreaks(withoutFrontmatter).replace(
		/!\[\[([^\]|#]+?\.pdf)#page=(\d+)(?:\|[^\]]*)?\]\]/gi,
		(_match, file: string, page: string) =>
			"\n```pdf-page\n" + `${file}#${page}\n` + "```\n",
	);
}

/**
 * Turn LaTeX page-break commands on a line of their own into page-break
 * markers. Lines inside fenced code blocks are left alone.
 */
function convertLatexPageBreaks(markdown: string): string {
	let fence: string | null = null;
	return markdown
		.split("\n")
		.map((line) => {
			const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
			if (fenceMatch) {
				const marker = fenceMatch[1];
				if (fence === null) fence = marker;
				else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
				return line;
			}
			if (fence === null && /^\s*\\(newpage|pagebreak|clearpage)\s*$/.test(line)) {
				return '\n<div class="report-page-break"></div>\n';
			}
			return line;
		})
		.join("\n");
}

function frontmatterString(value: unknown): string {
	if (value === undefined || value === null) return "";
	if (Array.isArray(value)) return value.map(String).join(", ");
	if (value instanceof Date) return value.toLocaleDateString();
	return String(value);
}

/** Title-block defaults from frontmatter, falling back to the note name and today. */
export function defaultMeta(plugin: PDFPageEmbedderPlugin, file: TFile): ReportMeta {
	const fm = plugin.app.metadataCache.getFileCache(file)?.frontmatter ?? {};
	const today = new Date().toLocaleDateString(undefined, {
		year: "numeric",
		month: "long",
		day: "numeric",
	});
	return {
		title: frontmatterString(fm.title) || file.basename,
		author: frontmatterString(fm.author ?? fm.authors),
		date: frontmatterString(fm.date) || today,
		abstract: frontmatterString(fm.abstract),
	};
}

/**
 * A note rendered as a printable report. It lives in a hidden container in
 * Obsidian's own document, so math, code highlighting and the plugin's
 * canvases render exactly as in reading view.
 */
export class Report {
	plugin: PDFPageEmbedderPlugin;
	file: TFile;
	root: HTMLElement;
	private component = new Component();
	private titleEl: HTMLElement;
	private tocEl: HTMLElement;
	private bodyEl: HTMLElement;
	private headings: HeadingEntry[] = [];

	private constructor(plugin: PDFPageEmbedderPlugin, file: TFile) {
		this.plugin = plugin;
		this.file = file;
		this.root = document.body.createDiv({ cls: "pdf-report-root" });
		this.titleEl = this.root.createDiv({ cls: "report-title-block" });
		this.tocEl = this.root.createEl("nav", { cls: "report-toc" });
		this.bodyEl = this.root.createDiv({
			cls: "report-body markdown-rendered markdown-preview-view",
		});
	}

	/** Render the note and wait until every embed, image and formula is drawn. */
	static async build(
		plugin: PDFPageEmbedderPlugin,
		file: TFile,
		onProgress: ProgressFn = () => {},
	): Promise<Report> {
		const report = new Report(plugin, file);
		try {
			let start = performance.now();
			onProgress("Rendering note…");
			const markdown = prepareMarkdown(await plugin.app.vault.cachedRead(file));
			report.component.load();
			await MarkdownRenderer.render(
				plugin.app,
				markdown,
				report.bodyEl,
				file.path,
				report.component,
			);
			logStep("Render markdown", start);
			start = performance.now();
			await report.waitUntilRendered(onProgress);
			logStep("Wait for embeds, math and images", start);
			report.decorate();
			return report;
		} catch (error) {
			report.destroy();
			throw error;
		}
	}

	private async waitUntilRendered(onProgress: ProgressFn) {
		// Let code block processors mount their renderers
		await new Promise((resolve) => window.setTimeout(resolve, 50));

		const renderers = [...this.plugin.activeRenderers].filter((r) =>
			this.root.contains(r.containerEl),
		);
		if (renderers.length > 0) {
			let done = 0;
			const total = renderers.length;
			onProgress(`Rendering PDF page embeds… 0/${total}`);
			const all = Promise.all(
				renderers.map((r) =>
					r.ready.then(() => {
						done++;
						onProgress(`Rendering PDF page embeds… ${done}/${total}`);
					}),
				),
			);
			const finished = await withTimeout(all.then(() => true), EMBED_TIMEOUT_MS);
			if (!finished) {
				console.warn(
					`[PDF report] ${total - done} PDF embeds did not finish rendering in time`,
				);
			}
		}

		// finishRenderMath() only settles once MathJax is loaded, which never
		// happens for a note without formulas, so skip it when there's no math
		const hasMath = this.bodyEl.querySelector(".math, mjx-container") !== null;
		if (hasMath) {
			onProgress("Typesetting math…");
			const start = performance.now();
			await withTimeout(finishRenderMath(), MATH_TIMEOUT_MS);
			logStep("Typeset math", start);
		}

		// Off-screen lazy images never load on their own, and a broken image
		// must not stall the export
		const images = Array.from(this.bodyEl.querySelectorAll("img"));
		if (images.length > 0) {
			onProgress("Loading images…");
			for (const img of images) img.loading = "eager";
			await Promise.all(
				images.map((img) =>
					withTimeout(img.decode().catch(() => undefined), IMAGE_TIMEOUT_MS),
				),
			);
		}
	}

	/** Section numbers and figure captions, added once after rendering. */
	private decorate() {
		const headingEls = Array.from(
			this.bodyEl.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6"),
		);
		const topLevel = Math.min(7, ...headingEls.map((h) => Number(h.tagName[1])));
		const counters = [0, 0, 0];
		for (const el of headingEls) {
			const level = Number(el.tagName[1]) - topLevel + 1;
			const text = el.textContent?.trim() ?? "";
			if (level > 3) continue;
			counters[level - 1]++;
			for (let i = level; i < counters.length; i++) counters[i] = 0;
			const number = counters.slice(0, level).join(".");
			el.addClass(`report-section-${level}`);
			el.prepend(createSpan({ cls: "report-secnum", text: number }));
			this.headings.push({ el, level, number, text });
		}

		let figure = 0;
		for (const container of Array.from(
			this.bodyEl.querySelectorAll<HTMLElement>(".pdf-page-embed-container"),
		)) {
			figure++;
			const file = container.dataset.pdfFile ?? "PDF";
			const page = container.dataset.pdfPage ?? "?";
			container.addClass("report-figure");
			container.createDiv({
				cls: "report-figcaption",
				text: `Figure ${figure}: ${file.replace(/\.pdf$/i, "")}, page ${page}`,
			});
		}

		this.buildToc();
	}

	private buildToc() {
		this.tocEl.empty();
		this.tocEl.createEl("h2", { cls: "report-toc-title", text: "Contents" });
		const list = this.tocEl.createDiv({ cls: "report-toc-list" });
		for (const heading of this.headings) {
			const row = list.createDiv({ cls: `report-toc-entry report-toc-level-${heading.level}` });
			row.createSpan({ cls: "report-toc-num", text: heading.number });
			row.createSpan({ cls: "report-toc-text", text: heading.text });
		}
	}

	/** Update the title block and layout classes for the current options. */
	apply(options: ReportExportOptions, meta: ReportMeta) {
		const root = this.root;
		root.toggleClass("report-numbered", options.numberedHeadings);
		root.toggleClass("report-show-toc", options.toc && this.headings.length > 0);
		root.toggleClass("report-show-captions", options.captions);
		root.toggleClass("report-show-title", options.titleBlock);
		root.toggleClass("report-hr-page-break", options.hrPageBreak);
		root.setCssProps({ "--report-font-size": `${options.fontSize}pt` });
		for (const font of ["modern", "classic", "charter"]) {
			root.toggleClass(`report-font-${font}`, options.font === font);
		}

		this.titleEl.empty();
		this.titleEl.createDiv({ cls: "report-title", text: meta.title });
		if (meta.author) this.titleEl.createDiv({ cls: "report-author", text: meta.author });
		if (meta.date) this.titleEl.createDiv({ cls: "report-date", text: meta.date });
		if (meta.abstract) {
			const abstract = this.titleEl.createDiv({ cls: "report-abstract" });
			abstract.createDiv({ cls: "report-abstract-title", text: "Abstract" });
			abstract.createDiv({ cls: "report-abstract-text", text: meta.abstract });
		}
	}

	/** Print the report to PDF bytes with Electron, from Obsidian's own window. */
	async print(options: ReportExportOptions): Promise<Uint8Array> {
		const printToPdf = getPrintToPdf();
		if (!printToPdf) {
			throw new Error("PDF printing isn't available in this version of Obsidian");
		}
		const start = performance.now();
		const margin = PAGE_MARGIN_MM / MM_PER_INCH;
		// The page margins are painted with the root background, which is the
		// theme's (dark) colour unless overridden inline for the print
		const html = document.documentElement;
		const body = document.body;
		const previous = [
			html.style.getPropertyValue("background"),
			html.style.getPropertyPriority("background"),
			body.style.getPropertyValue("background"),
			body.style.getPropertyPriority("background"),
		];
		html.style.setProperty("background", "#fff", "important");
		body.style.setProperty("background", "#fff", "important");
		body.addClass("pdf-report-printing");
		const restoreWindowBackground = whitenWindowBackground();
		try {
			const data = await printToPdf({
				pageSize: options.paper,
				printBackground: true,
				margins: { top: margin, bottom: margin, left: margin, right: margin },
				displayHeaderFooter: options.pageNumbers,
				headerTemplate: "<span></span>",
				footerTemplate:
					'<div style="width:100%;text-align:center;font-size:9pt;' +
					'font-family:\'Latin Modern Roman\',\'CMU Serif\',Georgia,serif;color:#000;">' +
					'<span class="pageNumber"></span></div>',
			});
			logStep("Print to PDF", start);
			return new Uint8Array(data);
		} finally {
			body.removeClass("pdf-report-printing");
			restoreWindowBackground();
			html.style.setProperty("background", previous[0], previous[1]);
			body.style.setProperty("background", previous[2], previous[3]);
		}
	}

	destroy() {
		this.component.unload();
		this.root.remove();
		document.body.removeClass("pdf-report-printing");
	}
}
