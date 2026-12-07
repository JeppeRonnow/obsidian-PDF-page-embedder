import { TFile } from "obsidian";
import * as pdfjsLib from "pdfjs-dist";
import { PDFDocumentProxy } from "pdfjs-dist";
import type PDFPageEmbedderPlugin from "./main";

let workerInit: Promise<void> | null = null;

/**
 * Load the bundled PDF.js worker from the plugin folder (once).
 * No network fallback: the worker ships with the plugin.
 */
export function ensureWorker(plugin: PDFPageEmbedderPlugin): Promise<void> {
	if (pdfjsLib.GlobalWorkerOptions.workerSrc) return Promise.resolve();
	if (!workerInit) {
		workerInit = (async () => {
			const workerPath = `${plugin.manifest.dir ?? ""}/pdf.worker.min.js`;
			let workerContent: string;
			try {
				workerContent = await plugin.app.vault.adapter.read(workerPath);
			} catch {
				throw new Error(
					"pdf.worker.min.js missing from plugin folder. Reinstall the plugin.",
				);
			}
			const blob = new Blob([workerContent], {
				type: "application/javascript",
			});
			const blobUrl = URL.createObjectURL(blob);
			plugin.workerBlobUrl = blobUrl;
			pdfjsLib.GlobalWorkerOptions.workerSrc = blobUrl;
		})().catch((error) => {
			// Allow a retry on the next call
			workerInit = null;
			throw error;
		});
	}
	return workerInit;
}

/** Reset worker state (called on plugin unload). */
export function resetWorker() {
	workerInit = null;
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
