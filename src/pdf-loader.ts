import { TFile } from "obsidian";
import { PDFDocumentProxy, openPdf } from "./pdfjs";
import type PDFPageEmbedderPlugin from "./main";

/**
 * Get a (cached) PDF document. The caller MUST call
 * plugin.pdfCache.release(file.path) when done with it.
 */
export async function getPdf(
	plugin: PDFPageEmbedderPlugin,
	file: TFile,
): Promise<PDFDocumentProxy> {
	return plugin.pdfCache.get(file.path, async () => {
		const arrayBuffer = await plugin.app.vault.readBinary(file);
		return await openPdf(new Uint8Array(arrayBuffer));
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
