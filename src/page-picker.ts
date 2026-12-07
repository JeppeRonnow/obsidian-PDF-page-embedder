import { App, Modal, Notice, Setting, TFile } from "obsidian";
import { PDFDocumentProxy } from "pdfjs-dist";
import type PDFPageEmbedderPlugin from "./main";
import { getPdf } from "./pdf-loader";
import { EmbedOptions, normalizeWidth } from "./utils";

const THUMB_WIDTH = 160; // CSS px

/** Advanced options as last used, remembered until Obsidian restarts. */
const lastOptions = {
	width: "",
	rotation: "0",
	alignment: "left" as "left" | "center" | "right",
	open: false,
};

/**
 * Thumbnail grid for picking PDF pages by sight.
 * Click toggles a page, shift-click selects a range.
 * In single mode, a click picks that page right away.
 */
export class PagePickerModal extends Modal {
	plugin: PDFPageEmbedderPlugin;
	file: TFile;
	single: boolean;
	onSubmit: (pages: number[], options: EmbedOptions) => void;

	private pdf: PDFDocumentProxy | null = null;
	private observer: IntersectionObserver | null = null;
	private canvases: HTMLCanvasElement[] = [];
	private cells = new Map<number, HTMLElement>();
	private selected = new Set<number>();
	private lastClicked: number | null = null;
	private countEl: HTMLElement | null = null;
	private closed = false;

	constructor(
		app: App,
		plugin: PDFPageEmbedderPlugin,
		file: TFile,
		onSubmit: (pages: number[], options: EmbedOptions) => void,
		single = false,
	) {
		super(app);
		this.plugin = plugin;
		this.file = file;
		this.onSubmit = onSubmit;
		this.single = single;
	}

	async onOpen() {
		const { contentEl, modalEl, titleEl } = this;
		modalEl.addClass("pdf-page-picker-modal");
		titleEl.setText(
			this.single ? `Pick a page: ${this.file.name}` : `Pick pages: ${this.file.name}`,
		);
		const loadingEl = contentEl.createDiv({ text: "Loading PDF…" });

		let pdf: PDFDocumentProxy;
		try {
			pdf = await getPdf(this.plugin, this.file);
		} catch (error) {
			const message = error instanceof Error ? error.message : "Unknown error";
			new Notice(`Could not open PDF: ${message}`);
			this.close();
			return;
		}
		if (this.closed) {
			this.plugin.pdfCache.release(this.file.path);
			return;
		}
		this.pdf = pdf;
		loadingEl.remove();

		// Use page 1's shape for placeholders so the grid doesn't jump
		const firstPage = await pdf.getPage(1);
		const firstViewport = firstPage.getViewport({ scale: 1 });
		const aspect = `${firstViewport.width} / ${firstViewport.height}`;
		firstPage.cleanup();

		const grid = contentEl.createDiv({ cls: "pdf-page-picker-grid" });
		this.observer = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const cell = entry.target as HTMLElement;
					this.observer?.unobserve(cell);
					void this.renderThumb(Number(cell.dataset.page), cell);
				}
			},
			{ root: grid, rootMargin: "300px 0px" },
		);

		for (let page = 1; page <= pdf.numPages; page++) {
			const cell = grid.createDiv({ cls: "pdf-page-picker-cell" });
			cell.dataset.page = String(page);
			const canvas = cell.createEl("canvas", { cls: "pdf-page-picker-thumb" });
			canvas.setCssProps({ "aspect-ratio": aspect });
			this.canvases.push(canvas);
			cell.createDiv({ cls: "pdf-page-picker-label", text: String(page) });
			cell.addEventListener("click", (event) =>
				this.handleClick(page, event.shiftKey),
			);
			this.cells.set(page, cell);
			this.observer.observe(cell);
		}

		this.renderAdvancedOptions(contentEl);

		if (this.single) {
			contentEl.createDiv({
				cls: "pdf-page-picker-hint",
				text: "Click a page to insert it.",
			});
			return;
		}

		const footer = new Setting(contentEl)
			.addButton((btn) =>
				btn.setButtonText("Select all").onClick(() => {
					for (let p = 1; p <= pdf.numPages; p++) this.selected.add(p);
					this.refreshSelection();
				}),
			)
			.addButton((btn) =>
				btn.setButtonText("Clear").onClick(() => {
					this.selected.clear();
					this.refreshSelection();
				}),
			)
			.addButton((btn) =>
				btn
					.setButtonText("Insert")
					.setCta()
					.onClick(() => this.submit()),
			);
		footer.setDesc("Click to select, shift-click to select a range.");
		this.countEl = footer.nameEl;
		this.refreshSelection();
	}

	/** Collapsible width / rotation / alignment options, applied to every inserted page. */
	private renderAdvancedOptions(containerEl: HTMLElement) {
		const details = containerEl.createEl("details", {
			cls: "pdf-page-picker-advanced",
		});
		details.open = lastOptions.open;
		details.addEventListener("toggle", () => {
			lastOptions.open = details.open;
		});
		details.createEl("summary", { text: "Advanced options" });

		if (this.plugin.settings.useNativeViewer) {
			details.createDiv({
				cls: "pdf-page-picker-hint",
				text: "These only apply to pdf-page blocks. You have native Obsidian embeds turned on in settings, so they will be ignored.",
			});
		}

		new Setting(details)
			.setName("Width")
			.setDesc("For example 600, 600px or 80%. Leave empty for full width.")
			.addText((text) =>
				text
					.setPlaceholder("100%")
					.setValue(lastOptions.width)
					.onChange((value) => {
						lastOptions.width = value;
					}),
			);

		new Setting(details).setName("Rotate").addDropdown((dropdown) =>
			dropdown
				.addOption("0", "None")
				.addOption("90", "90°")
				.addOption("180", "180°")
				.addOption("270", "270°")
				.setValue(lastOptions.rotation)
				.onChange((value) => {
					lastOptions.rotation = value;
				}),
		);

		new Setting(details).setName("Align").addDropdown((dropdown) =>
			dropdown
				.addOption("left", "Left")
				.addOption("center", "Center")
				.addOption("right", "Right")
				.setValue(lastOptions.alignment)
				.onChange((value) => {
					lastOptions.alignment = value as "left" | "center" | "right";
				}),
		);
	}

	/** Current advanced options, or null (with a notice) if the width is invalid. */
	private getOptions(): EmbedOptions | null {
		const options: EmbedOptions = {
			rotation: Number(lastOptions.rotation) || 0,
			alignment: lastOptions.alignment,
		};
		if (lastOptions.width.trim()) {
			const width = normalizeWidth(lastOptions.width);
			if (!width) {
				new Notice("Width must look like 600, 600px or 80%");
				return null;
			}
			options.width = width;
		}
		return options;
	}

	private handleClick(page: number, shift: boolean) {
		if (this.single) {
			const options = this.getOptions();
			if (!options) return;
			this.close();
			this.onSubmit([page], options);
			return;
		}

		if (shift && this.lastClicked !== null) {
			const from = Math.min(this.lastClicked, page);
			const to = Math.max(this.lastClicked, page);
			for (let p = from; p <= to; p++) this.selected.add(p);
		} else if (this.selected.has(page)) {
			this.selected.delete(page);
		} else {
			this.selected.add(page);
		}
		this.lastClicked = page;
		this.refreshSelection();
	}

	private refreshSelection() {
		for (const [page, cell] of this.cells) {
			cell.toggleClass("is-selected", this.selected.has(page));
		}
		const n = this.selected.size;
		this.countEl?.setText(`${n} page${n === 1 ? "" : "s"} selected`);
	}

	private submit() {
		if (this.selected.size === 0) {
			new Notice("Select at least one page");
			return;
		}
		const options = this.getOptions();
		if (!options) return;
		const pages = [...this.selected].sort((a, b) => a - b);
		this.close();
		this.onSubmit(pages, options);
	}

	private async renderThumb(pageNumber: number, cell: HTMLElement) {
		const canvas = cell.querySelector("canvas");
		if (!this.pdf || this.closed || !canvas) return;
		try {
			const page = await this.pdf.getPage(pageNumber);
			if (this.closed) return;
			const base = page.getViewport({ scale: 1 });
			const scale = (THUMB_WIDTH * window.devicePixelRatio) / base.width;
			const viewport = page.getViewport({ scale });
			canvas.width = Math.floor(viewport.width);
			canvas.height = Math.floor(viewport.height);
			const context = canvas.getContext("2d");
			if (!context) return;
			await page.render({ canvasContext: context, viewport }).promise;
			page.cleanup();
		} catch (error) {
			if (!this.closed) {
				console.error("Error rendering thumbnail", pageNumber, error);
			}
		}
	}

	onClose() {
		this.closed = true;
		this.observer?.disconnect();
		this.observer = null;
		// Free canvas memory
		for (const canvas of this.canvases) {
			canvas.width = 0;
			canvas.height = 0;
		}
		this.canvases = [];
		this.cells.clear();
		if (this.pdf) {
			this.plugin.pdfCache.release(this.file.path);
			this.pdf = null;
		}
		this.contentEl.empty();
	}
}
