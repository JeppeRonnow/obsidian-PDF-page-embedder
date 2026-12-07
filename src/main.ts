import {
	Plugin,
	MarkdownPostProcessorContext,
	Events,
	MarkdownView,
	TFile,
	WorkspaceLeaf,
} from "obsidian";
import {
	PDFPageEmbedderSettings,
	DEFAULT_SETTINGS,
	DEFAULT_EXPORT_OPTIONS,
	PDFPageEmbedderSettingTab,
} from "./settings";
import { registerCommands } from "./commands";
import { PDFPageRenderer, parsePDFPageBlock } from "./renderer";
import { PDFCache } from "./pdf-cache";
import { resetWorker } from "./pdf-loader";
import { addPdfHeaderAction } from "./pdf-view-insert";
import { ReportExportModal } from "./export/report-modal";
import { updateEmbedsAfterRename } from "./rename-update";

export default class PDFPageEmbedderPlugin extends Plugin {
	settings: PDFPageEmbedderSettings;
	pdfCache: PDFCache;
	events: Events;
	workerBlobUrl: string | null = null;
	/** Last markdown leaf the user was in; target for "insert current page". */
	lastMarkdownLeaf: WorkspaceLeaf | null = null;
	/** Header buttons added to PDF views, removed on unload. */
	headerActionEls: HTMLElement[] = [];
	/** Every mounted page embed; the report export waits on these. */
	activeRenderers = new Set<PDFPageRenderer>();

	async onload() {
		await this.loadSettings();

		// Initialize PDF cache
		this.pdfCache = new PDFCache();

		// Initialize event emitter for settings changes
		this.events = new Events();

		// Add settings tab
		this.addSettingTab(new PDFPageEmbedderSettingTab(this.app, this));

		// Register all commands
		registerCommands(this);

		// Register code block processor for pdf-page blocks
		this.registerMarkdownCodeBlockProcessor(
			"pdf-page",
			(source, el, ctx) => {
				this.processPDFPageBlock(source, el, ctx);
			},
		);

		// Keep pdf-page blocks pointing at a PDF when it's renamed or moved
		this.registerEvent(
			this.app.vault.on("rename", (file, oldPath) => {
				if (!(file instanceof TFile) || file.extension !== "pdf") return;
				if (!this.settings.updateEmbedsOnRename) return;
				void updateEmbedsAfterRename(this, file, oldPath);
			}),
		);

		// "Export as report PDF" in the file menu for notes
		this.registerEvent(
			this.app.workspace.on("file-menu", (menu, file) => {
				if (!(file instanceof TFile) || file.extension !== "md") return;
				menu.addItem((item) =>
					item
						.setTitle("Export as report PDF")
						.setIcon("file-output")
						.onClick(() => new ReportExportModal(this, file).open()),
				);
			}),
		);

		// Remember the last note and add the insert button to PDF views
		this.registerEvent(
			this.app.workspace.on("active-leaf-change", (leaf) => {
				if (leaf?.view instanceof MarkdownView) {
					this.lastMarkdownLeaf = leaf;
				}
				addPdfHeaderAction(this, leaf);
			}),
		);
		this.registerEvent(
			this.app.workspace.on("layout-change", () => {
				this.app.workspace.iterateAllLeaves((leaf) =>
					addPdfHeaderAction(this, leaf),
				);
			}),
		);
		this.app.workspace.onLayoutReady(() => {
			const active = this.app.workspace.getActiveViewOfType(MarkdownView);
			if (active) this.lastMarkdownLeaf = active.leaf;
			this.app.workspace.iterateAllLeaves((leaf) =>
				addPdfHeaderAction(this, leaf),
			);
		});
	}

	processPDFPageBlock(
		source: string,
		el: HTMLElement,
		ctx: MarkdownPostProcessorContext,
	) {
		// Clear any default rendering
		el.empty();

		const parsed = parsePDFPageBlock(source);

		if (!parsed) {
			el.createEl("div", {
				cls: "pdf-page-embed-error",
				text: "Invalid pdf-page block format. Use: filename.pdf#page or file: / page: format",
			});
			return;
		}

		const { filename, page, width, rotation, alignment } = parsed;

		// Get the PDF file
		const file = this.app.metadataCache.getFirstLinkpathDest(
			filename,
			ctx.sourcePath,
		);

		if (!file) {
			el.createEl("div", {
				cls: "pdf-page-embed-error",
				text: `PDF file not found: ${filename}`,
			});
			return;
		}

		if (file.extension !== "pdf") {
			el.createEl("div", {
				cls: "pdf-page-embed-error",
				text: `File is not a PDF: ${filename}`,
			});
			return;
		}

		// Use custom renderer with cache
		const renderer = new PDFPageRenderer(
			el,
			file,
			page,
			this.app,
			this.pdfCache,
			this.settings,
			this.events,
			this.manifest.dir || "",
			this,
			ctx,
			width,
			rotation,
			alignment,
		);
		ctx.addChild(renderer);
	}

	onunload() {
		// Remove header buttons we added to PDF views
		for (const el of this.headerActionEls) el.remove();
		this.headerActionEls = [];
		this.lastMarkdownLeaf = null;

		// Clear PDF cache on plugin unload
		if (this.pdfCache) {
			this.pdfCache.clear();
		}

		// Revoke worker blob URL and reset global workerSrc so it gets
		// re-initialized properly if the plugin is reloaded without an app restart.
		if (this.workerBlobUrl) {
			URL.revokeObjectURL(this.workerBlobUrl);
			this.workerBlobUrl = null;
		}
		resetWorker();
	}

	async loadSettings() {
		const data = ((await this.loadData()) ?? {}) as Partial<PDFPageEmbedderSettings>;
		this.settings = Object.assign({}, DEFAULT_SETTINGS, data);
		// Merge nested export options so new keys get defaults
		this.settings.exportDefaults = Object.assign(
			{},
			DEFAULT_EXPORT_OPTIONS,
			data.exportDefaults ?? {},
		);
	}

	/** Save without re-rendering every embed (used for remembered export options). */
	async saveSettingsQuietly() {
		await this.saveData(this.settings);
	}

	async saveSettings() {
		await this.saveData(this.settings);
		// Refresh all open views to apply new settings
		this.refreshOpenViews();
	}

	refreshOpenViews() {
		// Trigger a custom event that all renderers can listen to
		this.events.trigger("settings-changed");
	}
}
