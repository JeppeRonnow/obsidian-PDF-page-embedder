import {
	FileView,
	MarkdownView,
	Notice,
	SuggestModal,
	TFile,
	View,
	WorkspaceLeaf,
} from "obsidian";
import type PDFPageEmbedderPlugin from "./main";
import { buildSingleEmbed } from "./utils";
import { getPageCount } from "./pdf-loader";
import { SinglePageModal } from "./modals";

type PdfJsViewerLike = { currentPageNumber?: unknown; page?: unknown };
type PdfViewInternals = {
	viewer?: {
		child?: {
			pdfViewer?: PdfJsViewerLike & { pdfViewer?: PdfJsViewerLike };
		};
	};
};

/** True if the view is Obsidian's built-in PDF viewer showing a PDF file. */
export function isPdfView(view: View | null | undefined): view is FileView {
	return (
		!!view &&
		view.getViewType() === "pdf" &&
		view instanceof FileView &&
		view.file?.extension === "pdf"
	);
}

/**
 * Read the page currently shown in Obsidian's PDF viewer.
 * Uses undocumented internals, so every step is checked.
 */
export function getCurrentPdfPage(view: View): number | null {
	const child = (view as unknown as PdfViewInternals).viewer?.child;
	const candidates = [
		child?.pdfViewer?.pdfViewer?.currentPageNumber,
		child?.pdfViewer?.page,
		child?.pdfViewer?.currentPageNumber,
	];
	for (const value of candidates) {
		if (typeof value === "number" && Number.isInteger(value) && value > 0) {
			return value;
		}
	}
	return null;
}

const RECENT_NOTE_COUNT = 4;

/** Open markdown view for a note, preferring the one the user was last in. */
function findOpenView(
	plugin: PDFPageEmbedderPlugin,
	note: TFile,
): MarkdownView | null {
	const last = plugin.lastMarkdownLeaf?.view;
	if (last instanceof MarkdownView && last.file?.path === note.path) {
		return last;
	}
	for (const leaf of plugin.app.workspace.getLeavesOfType("markdown")) {
		if (leaf.view instanceof MarkdownView && leaf.view.file?.path === note.path) {
			return leaf.view;
		}
	}
	return null;
}

/** The most recently opened notes, newest first. */
function getRecentNotes(plugin: PDFPageEmbedderPlugin): TFile[] {
	const notes: TFile[] = [];
	const add = (file: unknown) => {
		if (
			file instanceof TFile &&
			file.extension === "md" &&
			!notes.includes(file)
		) {
			notes.push(file);
		}
	};
	// The note you were just in always comes first
	const last = plugin.lastMarkdownLeaf?.view;
	if (last instanceof MarkdownView) add(last.file);
	for (const path of plugin.app.workspace.getLastOpenFiles()) {
		if (notes.length >= RECENT_NOTE_COUNT) break;
		add(plugin.app.vault.getAbstractFileByPath(path));
	}
	return notes.slice(0, RECENT_NOTE_COUNT);
}

/** Lets the user choose which recent note gets the page. */
class RecentNoteModal extends SuggestModal<TFile> {
	notes: TFile[];
	plugin: PDFPageEmbedderPlugin;
	onChoose: (note: TFile) => void;

	constructor(
		plugin: PDFPageEmbedderPlugin,
		notes: TFile[],
		page: number | null,
		onChoose: (note: TFile) => void,
	) {
		super(plugin.app);
		this.plugin = plugin;
		this.notes = notes;
		this.onChoose = onChoose;
		this.setPlaceholder(
			page === null
				? "Insert into which note?"
				: `Insert page ${page} into which note?`,
		);
		this.setInstructions([
			{ command: "↑↓", purpose: "to navigate" },
			{ command: "↵", purpose: "to insert" },
			{ command: "esc", purpose: "to cancel" },
		]);
	}

	getSuggestions(query: string): TFile[] {
		const q = query.toLowerCase();
		return this.notes.filter((note) => note.path.toLowerCase().includes(q));
	}

	renderSuggestion(note: TFile, el: HTMLElement) {
		el.createEl("div", { text: note.basename });
		const isOpen = findOpenView(this.plugin, note) !== null;
		el.createEl("small", {
			text: isOpen ? `${note.path} · open, inserts at cursor` : `${note.path} · adds to end of note`,
			cls: "pdf-selector-path",
		});
	}

	onChooseSuggestion(note: TFile) {
		this.onChoose(note);
	}
}

async function insertIntoNote(
	plugin: PDFPageEmbedderPlugin,
	note: TFile,
	pdfFile: TFile,
	page: number,
) {
	const linkText = plugin.app.metadataCache.fileToLinktext(pdfFile, note.path);
	const content = buildSingleEmbed(
		linkText,
		page,
		plugin.settings.useNativeViewer,
	);

	const view = findOpenView(plugin, note);
	if (view) {
		// Open in a pane: insert at that pane's cursor
		view.editor.replaceSelection(content);
		new Notice(`Inserted page ${page} of ${pdfFile.name} into ${note.basename}`);
		return;
	}

	// Not open: append to the end of the file
	await plugin.app.vault.process(note, (data) => {
		let separator = "\n\n";
		if (data.length === 0 || data.endsWith("\n\n")) separator = "";
		else if (data.endsWith("\n")) separator = "\n";
		return data + separator + content;
	});
	new Notice(`Added page ${page} of ${pdfFile.name} to the end of ${note.basename}`);
}

/** Ask which recent note to use, then insert the page shown in the PDF view. */
export async function insertCurrentPdfPage(
	plugin: PDFPageEmbedderPlugin,
	view: FileView,
) {
	const pdfFile = view.file;
	if (!pdfFile) return;

	const notes = getRecentNotes(plugin);
	if (notes.length === 0) {
		new Notice("Open a note first, then come back to the PDF");
		return;
	}

	// Read the page now, before the modal takes focus
	const page = getCurrentPdfPage(view);

	new RecentNoteModal(plugin, notes, page, (note) => {
		if (page !== null) {
			void insertIntoNote(plugin, note, pdfFile, page);
			return;
		}
		// Could not read the viewer's page: ask instead
		void (async () => {
			const pageCount = await getPageCount(plugin, pdfFile);
			new SinglePageModal(plugin.app, pdfFile, pageCount, (chosen) => {
				void insertIntoNote(plugin, note, pdfFile, chosen);
			}).open();
		})();
	}).open();
}

const viewsWithAction = new WeakSet<View>();

/** Add an "insert into note" button to the header of a PDF view (once). */
export function addPdfHeaderAction(
	plugin: PDFPageEmbedderPlugin,
	leaf: WorkspaceLeaf | null,
) {
	const view = leaf?.view;
	if (!isPdfView(view) || viewsWithAction.has(view)) return;
	viewsWithAction.add(view);
	const el = view.addAction("file-plus", "Insert current page into note", () => {
		void insertCurrentPdfPage(plugin, view);
	});
	plugin.headerActionEls.push(el);
}
