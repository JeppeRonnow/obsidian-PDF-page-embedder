import { App, PluginSettingTab, Setting } from "obsidian";
import PDFPageEmbedderPlugin from "./main";

/** Options for "Export note as report PDF", remembered between exports. */
export interface ReportExportOptions {
	titleBlock: boolean;
	numberedHeadings: boolean;
	toc: boolean;
	captions: boolean;
	pageNumbers: boolean;
	paper: "A4" | "Letter";
	fontSize: 10 | 11 | 12;
	font: "modern" | "classic" | "charter";
	/** Markdown horizontal rules (---) start a new page instead of drawing a line. */
	hrPageBreak: boolean;
	openAfterExport: boolean;
}

export const DEFAULT_EXPORT_OPTIONS: ReportExportOptions = {
	titleBlock: true,
	numberedHeadings: true,
	toc: false,
	captions: true,
	pageNumbers: true,
	paper: "A4",
	fontSize: 11,
	font: "modern",
	hrPageBreak: true,
	openAfterExport: true,
};

export interface PDFPageEmbedderSettings {
	exportDefaults: ReportExportOptions;
	useNativeViewer: boolean;
	showPageNumber: boolean;
	/** Invisible pdf.js text layer so embed text can be selected and copied. */
	selectableText: boolean;
	openAtPage: boolean;
	enableHoverAnimation: boolean;
	renderQuality: "low" | "medium" | "high";
	/** Point pdf-page blocks at a PDF's new name when it's renamed or moved. */
	updateEmbedsOnRename: boolean;
}

export const DEFAULT_SETTINGS: PDFPageEmbedderSettings = {
	exportDefaults: { ...DEFAULT_EXPORT_OPTIONS },
	useNativeViewer: false,
	showPageNumber: false,
	selectableText: true,
	openAtPage: true,
	enableHoverAnimation: false,
	renderQuality: "medium",
	updateEmbedsOnRename: true,
};

export class PDFPageEmbedderSettingTab extends PluginSettingTab {
	plugin: PDFPageEmbedderPlugin;

	constructor(app: App, plugin: PDFPageEmbedderPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		const settings = this.plugin.settings;
		containerEl.empty();

		// Settings that change how embeds look re-render them; the rest save quietly
		const saveAndRerender = () => this.plugin.saveSettings();
		const save = () => this.plugin.saveSettingsQuietly();

		// --- Embeds -------------------------------------------------
		new Setting(containerEl).setName("Embeds").setHeading();

		new Setting(containerEl)
			.setName("Render quality")
			.setDesc(
				"Resolution pages are drawn at, not their size in the note. Higher is sharper but uses more memory.",
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("low", "Low (2×)")
					.addOption("medium", "Medium (3×)")
					.addOption("high", "High (4×)")
					.setValue(settings.renderQuality)
					.onChange(async (value) => {
						settings.renderQuality = value as "low" | "medium" | "high";
						await saveAndRerender();
					}),
			);

		new Setting(containerEl)
			.setName("Selectable text")
			.setDesc(
				"Drag across an embedded page to select its text and copy it. Scanned PDFs have no text to select.",
			)
			.addToggle((toggle) =>
				toggle.setValue(settings.selectableText).onChange(async (value) => {
					settings.selectableText = value;
					await saveAndRerender();
				}),
			);

		new Setting(containerEl)
			.setName("Show page number")
			.setDesc("Show \"Page N\" under each embedded page.")
			.addToggle((toggle) =>
				toggle.setValue(settings.showPageNumber).onChange(async (value) => {
					settings.showPageNumber = value;
					await saveAndRerender();
				}),
			);

		// --- Clicking -----------------------------------------------
		new Setting(containerEl).setName("Clicking").setHeading();

		new Setting(containerEl)
			.setName("Double-click opens the PDF")
			.setDesc("Open the PDF at that page when you double-click an embed.")
			.addToggle((toggle) =>
				toggle.setValue(settings.openAtPage).onChange(async (value) => {
					settings.openAtPage = value;
					await saveAndRerender();
					this.display(); // show or hide the hover setting
				}),
			);

		if (settings.openAtPage) {
			new Setting(containerEl)
				.setName("Hover animation")
				.setDesc("Fade embeds slightly on hover to show they can be opened.")
				.addToggle((toggle) =>
					toggle.setValue(settings.enableHoverAnimation).onChange(async (value) => {
						settings.enableHoverAnimation = value;
						await saveAndRerender();
					}),
				);
		}

		// --- Inserting ----------------------------------------------
		new Setting(containerEl).setName("Inserting").setHeading();

		new Setting(containerEl)
			.setName("Insert as")
			.setDesc(
				"Plugin embeds support width, rotation, alignment, text selection and the report export. Obsidian embeds work without this plugin.",
			)
			.addDropdown((dropdown) =>
				dropdown
					.addOption("plugin", "Plugin embeds (pdf-page blocks)")
					.addOption("native", "Obsidian embeds (![[file.pdf#page=N]])")
					.setValue(settings.useNativeViewer ? "native" : "plugin")
					.onChange(async (value) => {
						settings.useNativeViewer = value === "native";
						await save();
					}),
			);

		new Setting(containerEl)
			.setName("Update embeds when a PDF is renamed")
			.setDesc(
				"Obsidian updates normal links when you rename or move a file, but not pdf-page blocks. This keeps them working.",
			)
			.addToggle((toggle) =>
				toggle.setValue(settings.updateEmbedsOnRename).onChange(async (value) => {
					settings.updateEmbedsOnRename = value;
					await save();
				}),
			);

		// --- Report export ------------------------------------------
		new Setting(containerEl)
			.setName("Report export")
			.setDesc("Defaults for \"Export note as report PDF\". The export dialog also remembers your last choices.")
			.setHeading();

		const exportDefaults = settings.exportDefaults;
		new Setting(containerEl).setName("Font").addDropdown((dropdown) =>
			dropdown
				.addOption("modern", "Modern (Libertinus, sans headings)")
				.addOption("classic", "Classic LaTeX (Latin Modern)")
				.addOption("charter", "Charter")
				.setValue(exportDefaults.font)
				.onChange(async (value) => {
					exportDefaults.font = value as ReportExportOptions["font"];
					await save();
				}),
		);

		new Setting(containerEl).setName("Paper").addDropdown((dropdown) =>
			dropdown
				.addOption("A4", "A4")
				.addOption("Letter", "Letter")
				.setValue(exportDefaults.paper)
				.onChange(async (value) => {
					exportDefaults.paper = value as "A4" | "Letter";
					await save();
				}),
		);

		new Setting(containerEl).setName("Font size").addDropdown((dropdown) =>
			dropdown
				.addOption("10", "10 pt")
				.addOption("11", "11 pt")
				.addOption("12", "12 pt")
				.setValue(String(exportDefaults.fontSize))
				.onChange(async (value) => {
					exportDefaults.fontSize = Number(value) as 10 | 11 | 12;
					await save();
				}),
		);

		new Setting(containerEl)
			.setName("--- starts a new page")
			.setDesc("Otherwise it's a horizontal line. \\newpage on its own line always starts a new page.")
			.addToggle((toggle) =>
				toggle.setValue(exportDefaults.hrPageBreak).onChange(async (value) => {
					exportDefaults.hrPageBreak = value;
					await save();
				}),
			);
	}
}
