import { App, SuggestModal, TFile, Modal, Setting, Notice } from "obsidian";
import { parsePageSpec } from "./embed-blocks";

export class PDFSelectorModal extends SuggestModal<TFile> {
	onSelectCallback: (file: TFile) => void;

	constructor(app: App, onSelectCallback: (file: TFile) => void) {
		super(app);
		this.onSelectCallback = onSelectCallback;
	}

	getSuggestions(query: string): TFile[] {
		// Get all PDF files
		const pdfFiles = this.app.vault
			.getFiles()
			.filter((file: TFile) => file.extension === "pdf");

		// Sort by modification time (most recent first)
		pdfFiles.sort((a: TFile, b: TFile) => b.stat.mtime - a.stat.mtime);

		// Filter by query if provided
		if (query) {
			return pdfFiles.filter((file: TFile) =>
				file.name.toLowerCase().includes(query.toLowerCase()),
			);
		}

		return pdfFiles;
	}

	renderSuggestion(file: TFile, el: HTMLElement) {
		el.createEl("div", { text: file.name });
		el.createEl("small", {
			text: file.path,
			cls: "pdf-selector-path",
		});
	}

	onChooseSuggestion(file: TFile) {
		this.onSelectCallback(file);
	}
}

/**
 * Ask for a list of pages like "1-5, 8, 12-" (12- means to the last page).
 */
export class PageRangeModal extends Modal {
	file: TFile;
	pageCount: number;
	onSubmit: (pages: number[]) => void;
	onPickVisually?: () => void;
	specInput = "";

	constructor(
		app: App,
		file: TFile,
		pageCount: number,
		onSubmit: (pages: number[]) => void,
		onPickVisually?: () => void,
	) {
		super(app);
		this.file = file;
		this.pageCount = pageCount;
		this.onSubmit = onSubmit;
		this.onPickVisually = onPickVisually;
	}

	onOpen() {
		const { contentEl } = this;

		contentEl.empty();
		this.titleEl.setText("Select pages");
		contentEl.createEl("p", {
			text: `PDF: ${this.file.name} (${this.pageCount} pages)`,
			cls: "pdf-info",
		});

		new Setting(contentEl)
			.setName("Pages")
			.setDesc(
				`For example 1-5, 8, 12- (12- means page 12 to the end, ${this.pageCount}).`,
			)
			.addText((text) => {
				text.setPlaceholder(`1-${this.pageCount}`)
					.setValue(this.specInput)
					.onChange((value) => {
						this.specInput = value;
					});
				text.inputEl.addEventListener("keydown", (e) => {
					if (e.key === "Enter") {
						e.preventDefault();
						this.handleSubmit();
					}
				});
				window.setTimeout(() => text.inputEl.focus(), 0);
			});

		const buttons = new Setting(contentEl);
		if (this.onPickVisually) {
			const pick = this.onPickVisually;
			buttons.addButton((btn) =>
				btn.setButtonText("Pick visually…").onClick(() => {
					this.close();
					pick();
				}),
			);
		}
		buttons
			.addButton((btn) =>
				btn.setButtonText("Cancel").onClick(() => {
					this.close();
				}),
			)
			.addButton((btn) =>
				btn
					.setButtonText("Insert")
					.setCta()
					.onClick(() => {
						this.handleSubmit();
					}),
			);
	}

	handleSubmit() {
		const spec = this.specInput.trim() || `1-${this.pageCount}`;
		const result = parsePageSpec(spec, this.pageCount);
		if ("error" in result) {
			new Notice(result.error);
			return;
		}
		this.close();
		this.onSubmit(result.pages);
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}

export class SinglePageModal extends Modal {
	file: TFile;
	pageCount: number;
	onSubmit: (page: number) => void;
	onPickVisually?: () => void;
	pageInput = "";

	constructor(
		app: App,
		file: TFile,
		pageCount: number,
		onSubmit: (page: number) => void,
		onPickVisually?: () => void,
	) {
		super(app);
		this.file = file;
		this.pageCount = pageCount;
		this.onSubmit = onSubmit;
		this.onPickVisually = onPickVisually;
	}

	onOpen() {
		const { contentEl } = this;

		contentEl.empty();
		contentEl.createEl("h2", { text: "Select page to embed" });
		contentEl.createEl("p", {
			text: `PDF: ${this.file.name} (${this.pageCount} pages)`,
			cls: "pdf-info",
		});

		new Setting(contentEl)
			.setName("Page number")
			.setDesc(`Page to embed (1-${this.pageCount})`)
			.addText((text) =>
				text
					.setPlaceholder("1")
					.setValue(this.pageInput)
					.onChange((value) => {
						this.pageInput = value;
					})
					.inputEl.addEventListener("keydown", (e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							this.handleSubmit();
						}
					}),
			);

		new Setting(contentEl)
			.addButton((btn) =>
				btn
					.setButtonText("Insert")
					.setCta()
					.onClick(() => {
						this.handleSubmit();
					}),
			)
			.addButton((btn) =>
				btn.setButtonText("Cancel").onClick(() => {
					this.close();
				}),
			);

		if (this.onPickVisually) {
			const pick = this.onPickVisually;
			new Setting(contentEl).addButton((btn) =>
				btn.setButtonText("Pick visually…").onClick(() => {
					this.close();
					pick();
				}),
			);
		}
	}

	handleSubmit() {
		const page = parseInt(this.pageInput, 10);

		if (isNaN(page) || page < 1) {
			new Notice("Please enter a valid page number");
			return;
		}

		if (page < 1 || page > this.pageCount) {
			new Notice(`Page must be between 1 and ${this.pageCount}`);
			return;
		}

		this.close();
		this.onSubmit(page);
	}

	onClose() {
		const { contentEl } = this;
		contentEl.empty();
	}
}
