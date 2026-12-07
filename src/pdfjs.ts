import { loadPdfJs } from "obsidian";

/*
 * The plugin uses the PDF.js that ships with Obsidian (loadPdfJs) instead of
 * bundling its own copy. These are the parts of its API we use; they are the
 * same in PDF.js 3, 4 and 5 apart from the text layer (see TextLayerApi).
 */

export interface PageViewport {
	width: number;
	height: number;
}

export interface RenderTask {
	promise: Promise<void>;
	cancel(): void;
}

export interface TextItem {
	str: string;
	hasEOL: boolean;
}

export interface TextContent {
	items: Array<TextItem | { type: string }>;
}

export interface PDFPageProxy {
	getViewport(params: { scale: number; rotation?: number }): PageViewport;
	render(params: {
		canvasContext: CanvasRenderingContext2D;
		viewport: PageViewport;
	}): RenderTask;
	getTextContent(): Promise<TextContent>;
	cleanup(): void;
}

export interface PDFDocumentProxy {
	numPages: number;
	getPage(pageNumber: number): Promise<PDFPageProxy>;
	destroy(): Promise<void>;
}

interface TextLayerParams {
	textContentSource: TextContent;
	container: HTMLElement;
	viewport: PageViewport;
}

/** PDF.js 4+: `new TextLayer(params).render()`; PDF.js 3: `renderTextLayer(params)`. */
interface TextLayerApi {
	TextLayer?: new (params: TextLayerParams) => {
		render(): Promise<void>;
		cancel(): void;
	};
	renderTextLayer?: (params: TextLayerParams & { textDivs: HTMLElement[] }) => {
		promise: Promise<void>;
		cancel(): void;
	};
}

interface PdfJsLib extends TextLayerApi {
	getDocument(source: { data: Uint8Array }): { promise: Promise<PDFDocumentProxy> };
}

let pdfjs: Promise<PdfJsLib> | null = null;

/** Obsidian's PDF.js, loaded once. Its worker is already set up by Obsidian. */
export function getPdfjs(): Promise<PdfJsLib> {
	if (!pdfjs) {
		pdfjs = (loadPdfJs() as Promise<PdfJsLib>).catch((error: unknown) => {
			pdfjs = null;
			throw error;
		});
	}
	return pdfjs;
}

/** Open a PDF from its bytes. PDF.js takes ownership of the buffer. */
export async function openPdf(data: Uint8Array): Promise<PDFDocumentProxy> {
	const lib = await getPdfjs();
	return await lib.getDocument({ data }).promise;
}

/** A running text layer render that can be cancelled. */
export interface TextLayerTask {
	promise: Promise<void>;
	cancel(): void;
}

/** Draw the selectable text layer, whichever PDF.js version Obsidian has. */
export async function renderTextLayer(params: TextLayerParams): Promise<TextLayerTask> {
	const lib = await getPdfjs();
	if (lib.TextLayer) {
		const layer = new lib.TextLayer(params);
		return { promise: layer.render(), cancel: () => layer.cancel() };
	}
	if (lib.renderTextLayer) {
		return lib.renderTextLayer({ ...params, textDivs: [] });
	}
	throw new Error("This version of Obsidian has no PDF text layer");
}
