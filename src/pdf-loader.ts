import { TFile } from "obsidian";
import * as pdfjsLib from "pdfjs-dist";
import { PDFDocumentProxy } from "pdfjs-dist";
import type PDFPageEmbedderPlugin from "./main";
import workerSource from "pdf-worker-source";

/**
 * Start the PDF.js worker from the copy bundled into main.js (once).
 * Obsidian installs only main.js, manifest.json and styles.css, so the
 * worker can't be a separate file.
 */
export function ensureWorker(plugin: PDFPageEmbedderPlugin): Promise<void> {
	if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
		const blob = new Blob([workerSource], { type: "application/javascript" });
		const blobUrl = URL.createObjectURL(blob);
		plugin.workerBlobUrl = blobUrl;
		pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl;
	}
	return Promise.resolve();
}

/** Reset worker state (called on plugin unload). */
export function resetWorker() {
	pdfjsLib.GlobalWorkerOptions.workerSrc = "";
}

/**
 * Get a (cached) PDF document. The caller MUST call
 * plugin.pdfCache.release(file.path) when done with it.
 */
export async function getPdf(
	plugin: PDFPageEmbedderPlugin,
	file: TFile,
): Promise<PDFDocumentProxy> {
	await ensureWorker(plugin);
	return plugin.pdfCache.get(file.path, async () => {
		const arrayBuffer = await plugin.app.vault.readBinary(file);
		return await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
	});
}

/** Page count of a PDF, using the shared cache. */
export async function getPageCount(
	plugin: PDFPageEmbedderPlugin,
	file: TFile,
): Promise<number> {
	const pdf = await getPdf(plugin, file);
	try {
		return pdf.numPages;
	} finally {
		plugin.pdfCache.release(file.path);
	}
}

/** Plain text of one page, with line breaks where the PDF has them. */
export async function getPageText(
	plugin: PDFPageEmbedderPlugin,
	file: TFile,
	pageNumber: number,
): Promise<string> {
	const pdf = await getPdf(plugin, file);
	try {
		const page = await pdf.getPage(pageNumber);
		const textContent = await page.getTextContent();
		page.cleanup();
		return textContent.items
			.map((item) => {
				if (!("str" in item)) return "";
				return `${item.str}${item.hasEOL ? "\n" : " "}`;
			})
			.join("")
			.replace(/[ \t]+\n/g, "\n")
			.trim();
	} finally {
		plugin.pdfCache.release(file.path);
	}
}
