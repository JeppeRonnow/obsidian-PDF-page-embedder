import {
	ButtonComponent,
	DropdownComponent,
	ExtraButtonComponent,
	Modal,
	Notice,
	Setting,
	TFile,
	debounce,
	normalizePath,
} from "obsidian";
import * as pdfjsLib from "pdfjs-dist";
import { PDFDocumentProxy } from "pdfjs-dist";
import type PDFPageEmbedderPlugin from "../main";
import type { ReportExportOptions } from "../settings";
import { ensureWorker } from "../pdf-loader";
import { Report, ReportMeta, defaultMeta } from "./report-builder";
import { REPORT_FONTS, ReportFont, injectReportFonts, loadReportFonts } from "./fonts";

/** Preview zoom: fit a whole page, fit the width, or a share of real size. */
type PreviewZoom = "fit-page" | "fit-width" | "25" | "50" | "75" | "100";

const ZOOM_STEPS: PreviewZoom[] = ["25", "50", "75", "100"];
const ZOOM_LABELS: Record<PreviewZoom, string> = {
	"fit-page": "Fit page",
	"fit-width": "Fit width",
	"25": "25%",
	"50": "50%",
	"75": "75%",
	"100": "100%",
};
/** CSS px per inch, so "100%" shows the page at its real size. */
const CSS_PX_PER_INCH = 96;

/** Last zoom used, kept until Obsidian restarts. */
let lastZoom: PreviewZoom = "fit-page";

/**
 * Export dialog: options on the right, an exact preview of the resulting
 * PDF on the left. The preview is the real printed PDF, drawn with pdf.js.
 */
export class ReportExportModal extends Modal {
	plugin: PDFPageEmbedderPlugin;
	file: TFile;
	options: ReportExportOptions;
	meta: ReportMeta;

	private report: Report | null = null;
	private fontStyle: HTMLStyleElement | null = null;
	private previewEl!: HTMLElement;
	private statusEl!: HTMLElement;
	private exportButton: ButtonComponent | null = null;
	private pdfBytes: Uint8Array | null = null;
	private previewDoc: PDFDocumentProxy | null = null;
	private previewCanvases: HTMLCanvasElement[] = [];
	private previewObserver: IntersectionObserver | null = null;
	private previewGeneration = 0;
	private zoom: PreviewZoom = lastZoom;
	private zoomDropdown: DropdownComponent | null = null;
	private generation = 0;
	private closed = false;

	private schedulePreview = debounce(() => void this.updatePreview(), 400, true);

	constructor(plugin: PDFPageEmbedderPlugin, file: TFile) {
		super(plugin.app);
		this.plugin = plugin;
		this.file = file;
		this.options = { ...plugin.settings.exportDefaults };
		this.meta = defaultMeta(plugin, file);
	}

	async onOpen() {
		const { modalEl, contentEl, titleEl } = this;
		modalEl.addClass("pdf-report-modal");
		titleEl.setText(`Export as report: ${this.file.basename}`);

		const layout = contentEl.createDiv({ cls: "pdf-report-modal-layout" });
		const previewPane = layout.createDiv({ cls: "pdf-report-preview-pane" });
		const toolbar = previewPane.createDiv({ cls: "pdf-report-toolbar" });
		this.statusEl = toolbar.createDiv({
			cls: "pdf-report-status",
			text: "Rendering note…",
		});
		this.renderZoomControls(toolbar.createDiv({ cls: "pdf-report-zoom" }));
		this.previewEl = previewPane.createDiv({ cls: "pdf-report-preview" });
		const optionsPane = layout.createDiv({ cls: "pdf-report-options" });
		this.renderOptions(optionsPane);

		this.fontStyle = injectReportFonts();
		try {
			await loadReportFonts(this.options.font);
			this.report = await Report.build(this.plugin, this.file, (message) => {
				if (!this.closed) this.statusEl.setText(message);
			});
		} catch (error) {
			this.showError(error);
			return;
		}
		if (this.closed) {
			this.report.destroy();
			this.report = null;
			return;
		}
		await this.updatePreview();
	}

	private renderZoomControls(containerEl: HTMLElement) {
		new ExtraButtonComponent(containerEl)
			.setIcon("zoom-out")
			.setTooltip("Zoom out")
			.onClick(() => this.stepZoom(-1));
		this.zoomDropdown = new DropdownComponent(containerEl);
		for (const [id, label] of Object.entries(ZOOM_LABELS)) {
			this.zoomDropdown.addOption(id, label);
		}
		this.zoomDropdown.setValue(this.zoom).onChange((v) => this.setZoom(v as PreviewZoom));
		new ExtraButtonComponent(containerEl)
			.setIcon("zoom-in")
			.setTooltip("Zoom in")
			.onClick(() => this.stepZoom(1));
	}

	/** Width of a preview page in CSS px for the current zoom. */
	private previewPageWidth(): number {
		const pageRatio = this.pageRatio();
		const availableWidth = Math.max(200, this.previewEl.clientWidth - 32);
		const availableHeight = Math.max(200, this.previewEl.clientHeight - 32);
		switch (this.zoom) {
			case "fit-width":
				return availableWidth;
			case "fit-page":
				return Math.min(availableWidth, availableHeight / pageRatio);
			default: {
				const inches = this.options.paper === "Letter" ? 8.5 : 210 / 25.4;
				return (inches * CSS_PX_PER_INCH * Number(this.zoom)) / 100;
			}
		}
	}

	private pageRatio(): number {
		return this.options.paper === "Letter" ? 11 / 8.5 : 297 / 210;
	}

	private stepZoom(direction: 1 | -1) {
		// From a fit mode, step from the nearest percentage
		const current =
			this.zoom === "fit-page" || this.zoom === "fit-width"
				? (this.previewPageWidth() /
						((this.options.paper === "Letter" ? 8.5 : 210 / 25.4) *
							CSS_PX_PER_INCH)) *
					100
				: Number(this.zoom);
		const steps = ZOOM_STEPS.map(Number);
		const next =
			direction > 0
				? steps.find((s) => s > current + 1)
				: [...steps].reverse().find((s) => s < current - 1);
		if (next !== undefined) this.setZoom(String(next) as PreviewZoom);
	}

	private setZoom(zoom: PreviewZoom) {
		this.zoom = zoom;
		lastZoom = zoom;
		this.zoomDropdown?.setValue(zoom);
		if (this.previewDoc) this.layoutPreview(this.previewDoc);
	}

	private renderOptions(containerEl: HTMLElement) {
		const changed = () => {
			this.setExportEnabled(false);
			this.statusEl.setText("Updating preview…");
			this.schedulePreview();
		};
		const optionChanged = () => {
			this.plugin.settings.exportDefaults = { ...this.options };
			void this.plugin.saveSettingsQuietly();
			changed();
		};

		new Setting(containerEl).setName("Title block").setHeading();
		new Setting(containerEl)
			.setName("Show title block")
			.addToggle((t) =>
				t.setValue(this.options.titleBlock).onChange((v) => {
					this.options.titleBlock = v;
					optionChanged();
				}),
			);
		const textField = (name: string, key: keyof ReportMeta, multiline = false) => {
			const setting = new Setting(containerEl).setName(name);
			if (multiline) {
				setting.addTextArea((t) =>
					t.setValue(this.meta[key]).onChange((v) => {
						this.meta[key] = v;
						changed();
					}),
				);
			} else {
				setting.addText((t) =>
					t.setValue(this.meta[key]).onChange((v) => {
						this.meta[key] = v;
						changed();
					}),
				);
			}
		};
		textField("Title", "title");
		textField("Author", "author");
		textField("Date", "date");
		textField("Abstract", "abstract", true);

		new Setting(containerEl).setName("Layout").setHeading();
		const toggle = (
			name: string,
			key:
				| "numberedHeadings"
				| "toc"
				| "captions"
				| "pageNumbers"
				| "hrPageBreak"
				| "openAfterExport",
			desc?: string,
		) => {
			const setting = new Setting(containerEl).setName(name).addToggle((t) =>
				t.setValue(this.options[key]).onChange((v) => {
					this.options[key] = v;
					if (key === "openAfterExport") {
						this.plugin.settings.exportDefaults = { ...this.options };
						void this.plugin.saveSettingsQuietly();
					} else {
						optionChanged();
					}
				}),
			);
			if (desc) setting.setDesc(desc);
		};
		toggle("Numbered headings", "numberedHeadings", "1, 1.1, 1.1.1 like LaTeX sections.");
		toggle("Table of contents", "toc");
		toggle("Figure captions", "captions", "Under each embedded PDF page.");
		toggle("Page numbers", "pageNumbers");
		toggle(
			"--- starts a new page",
			"hrPageBreak",
			"Otherwise it's a horizontal line. \\newpage on its own line always starts a new page.",
		);

		new Setting(containerEl).setName("Paper").addDropdown((d) =>
			d
				.addOption("A4", "A4")
				.addOption("Letter", "Letter")
				.setValue(this.options.paper)
				.onChange((v) => {
					this.options.paper = v as "A4" | "Letter";
					optionChanged();
				}),
		);
		new Setting(containerEl).setName("Font").addDropdown((d) => {
			for (const [id, label] of Object.entries(REPORT_FONTS)) d.addOption(id, label);
			d.setValue(this.options.font).onChange(async (v) => {
				this.options.font = v as ReportFont;
				await loadReportFonts(this.options.font);
				optionChanged();
			});
		});
		new Setting(containerEl).setName("Font size").addDropdown((d) =>
			d
				.addOption("10", "10 pt")
				.addOption("11", "11 pt")
				.addOption("12", "12 pt")
				.setValue(String(this.options.fontSize))
				.onChange((v) => {
					this.options.fontSize = Number(v) as 10 | 11 | 12;
					optionChanged();
				}),
		);

		new Setting(containerEl).setName("Export").setHeading();
		toggle("Open after export", "openAfterExport");
		new Setting(containerEl)
			.setDesc(`Saves ${this.targetPath()}`)
			.addButton((b) => {
				b.setButtonText("Export PDF")
					.setCta()
					.setDisabled(true)
					.onClick(() => void this.exportPdf());
				this.exportButton = b;
			});
	}

	private setExportEnabled(enabled: boolean) {
		// Use the component, not the DOM element: ButtonComponent ignores
		// clicks while its own disabled flag is set
		this.exportButton?.setDisabled(!enabled);
	}

	private targetPath(): string {
		const folder = this.file.parent?.path ?? "";
		const name = `${this.file.basename}.pdf`;
		return normalizePath(folder && folder !== "/" ? `${folder}/${name}` : name);
	}

	/** Print with the current options and draw the result in the preview. */
	private async updatePreview() {
		if (!this.report || this.closed) return;
		const generation = ++this.generation;
		this.setExportEnabled(false);
		this.statusEl.setText("Updating preview…");

		let bytes: Uint8Array;
		try {
			this.report.apply(this.options, this.meta);
			this.statusEl.setText("Printing PDF…");
			bytes = await this.report.print(this.options);
		} catch (error) {
			if (generation === this.generation) this.showError(error);
			return;
		}
		if (generation !== this.generation || this.closed) return;
		this.pdfBytes = bytes;

		try {
			this.statusEl.setText("Loading preview…");
			await ensureWorker(this.plugin);
			// pdf.js takes ownership of the buffer, so give it a copy
			const doc = await pdfjsLib.getDocument({ data: bytes.slice() }).promise;
			if (generation !== this.generation || this.closed) {
				void doc.destroy();
				return;
			}
			this.showPreview(doc, generation);
			const sizeKb = Math.round(bytes.byteLength / 1024);
			this.statusEl.setText(
				`${doc.numPages} page${doc.numPages === 1 ? "" : "s"} · ${sizeKb} KB`,
			);
			this.setExportEnabled(true);
		} catch (error) {
			if (generation === this.generation) this.showError(error);
		}
	}

	/** Show a newly printed PDF in the preview, replacing the previous one. */
	private showPreview(doc: PDFDocumentProxy, _generation: number) {
		const previous = this.previewDoc;
		this.previewDoc = doc;
		this.layoutPreview(doc);
		if (previous && previous !== doc) void previous.destroy();
	}

	/**
	 * Lay out one placeholder per page at the current zoom, keeping the
	 * scroll position, and draw pages only as they come into view.
	 */
	private layoutPreview(doc: PDFDocumentProxy) {
		const scrollRatio =
			this.previewEl.scrollHeight > 0
				? this.previewEl.scrollTop / this.previewEl.scrollHeight
				: 0;
		this.clearPages();
		const generation = ++this.previewGeneration;

		const width = Math.round(this.previewPageWidth());
		// Sharp enough on screen without drawing huge bitmaps
		const pixelRatio = Math.min(window.devicePixelRatio || 1, 1.5);
		const height = Math.round(width * this.pageRatio());
		this.previewEl.toggleClass("is-grid", width < this.previewEl.clientWidth / 2);

		this.previewObserver = new IntersectionObserver(
			(entries) => {
				for (const entry of entries) {
					if (!entry.isIntersecting) continue;
					const canvas = entry.target as HTMLCanvasElement;
					this.previewObserver?.unobserve(canvas);
					void this.drawPreviewPage(
						doc,
						Number(canvas.dataset.page),
						canvas,
						width,
						pixelRatio,
						generation,
					);
				}
			},
			{ root: this.previewEl, rootMargin: "600px 0px" },
		);

		for (let i = 1; i <= doc.numPages; i++) {
			const canvas = this.previewEl.createEl("canvas", {
				cls: "pdf-report-preview-page",
			});
			canvas.dataset.page = String(i);
			canvas.setCssProps({ width: `${width}px`, height: `${height}px` });
			this.previewCanvases.push(canvas);
			this.previewObserver.observe(canvas);
		}
		this.previewEl.scrollTop = scrollRatio * this.previewEl.scrollHeight;
	}

	private async drawPreviewPage(
		doc: PDFDocumentProxy,
		pageNumber: number,
		canvas: HTMLCanvasElement,
		width: number,
		pixelRatio: number,
		generation: number,
	) {
		try {
			const page = await doc.getPage(pageNumber);
			if (generation !== this.previewGeneration || this.closed) return;
			const base = page.getViewport({ scale: 1 });
			const viewport = page.getViewport({ scale: (width * pixelRatio) / base.width });
			canvas.width = Math.floor(viewport.width);
			canvas.height = Math.floor(viewport.height);
			canvas.setCssProps({
				height: `${Math.round((width * base.height) / base.width)}px`,
			});
			const context = canvas.getContext("2d");
			if (context) {
				await page.render({ canvasContext: context, viewport }).promise;
			}
			page.cleanup();
		} catch (error) {
			if (generation === this.previewGeneration && !this.closed) {
				console.error("[PDF report] Preview page failed", pageNumber, error);
			}
		}
	}

	private async exportPdf() {
		if (!this.pdfBytes) return;
		const path = this.targetPath();
		const data = this.pdfBytes.buffer.slice(
			this.pdfBytes.byteOffset,
			this.pdfBytes.byteOffset + this.pdfBytes.byteLength,
		) as ArrayBuffer;
		try {
			const existing = this.app.vault.getAbstractFileByPath(path);
			let pdfFile: TFile;
			if (existing instanceof TFile) {
				await this.app.vault.modifyBinary(existing, data);
				pdfFile = existing;
			} else {
				pdfFile = await this.app.vault.createBinary(path, data);
			}
			new Notice(`Exported ${path}`);
			this.close();
			if (this.options.openAfterExport) {
				await this.app.workspace.getLeaf("tab").openFile(pdfFile);
			}
		} catch (error) {
			this.showError(error);
		}
	}

	private showError(error: unknown) {
		const message = error instanceof Error ? error.message : String(error);
		console.error("[PDF report] Export failed:", error);
		this.statusEl.setText(`Export failed: ${message}`);
		this.statusEl.addClass("mod-warning");
	}

	/** Remove the page canvases and free their memory. */
	private clearPages() {
		this.previewObserver?.disconnect();
		this.previewObserver = null;
		for (const canvas of this.previewCanvases) {
			canvas.width = 0;
			canvas.height = 0;
		}
		this.previewCanvases = [];
		this.previewEl.empty();
	}

	private clearPreview() {
		this.previewGeneration++;
		this.clearPages();
		if (this.previewDoc) {
			void this.previewDoc.destroy();
			this.previewDoc = null;
		}
	}

	onClose() {
		this.closed = true;
		this.generation++;
		this.clearPreview();
		this.report?.destroy();
		this.report = null;
		this.fontStyle?.remove();
		this.fontStyle = null;
		this.pdfBytes = null;
		this.contentEl.empty();
	}
}
