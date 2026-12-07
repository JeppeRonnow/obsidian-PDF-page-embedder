/** Per-embed display options for pdf-page code blocks. */
export interface EmbedOptions {
	/** CSS width, e.g. "600px" or "80%". */
	width?: string;
	/** 0, 90, 180 or 270. */
	rotation?: number;
	alignment?: "left" | "center" | "right";
}

/** "|width:600px|rotate:90|center" style suffix for the simple block format. */
function embedParams(options?: EmbedOptions): string {
	if (!options) return "";
	let params = "";
	if (options.width) params += `|width:${options.width}`;
	if (options.rotation) params += `|rotate:${options.rotation}`;
	if (options.alignment === "center" || options.alignment === "right") {
		params += `|${options.alignment}`;
	}
	return params;
}

/** Markdown for a single embedded PDF page. */
export function buildSingleEmbed(
	fileName: string,
	page: number,
	useNativeViewer: boolean,
	options?: EmbedOptions,
): string {
	if (useNativeViewer) {
		// Native embeds don't support these options
		return `![[${fileName}#page=${page}]]\n`;
	}
	return (
		"```pdf-page\n" +
		`${fileName}#${page}${embedParams(options)}\n` +
		"```\n"
	);
}

/** Markdown for several embedded PDF pages, separated by blank lines. */
export function generatePageEmbeds(
	fileName: string,
	pages: number[],
	useNativeViewer: boolean,
	options?: EmbedOptions,
): string {
	return pages
		.map(
			(page) =>
				buildSingleEmbed(fileName, page, useNativeViewer, options) + "\n",
		)
		.join("");
}

/**
 * Turn user input into a CSS width: "600" -> "600px", "80%" stays.
 * Returns null for empty or invalid input.
 */
export function normalizeWidth(input: string): string | null {
	const value = input.trim();
	if (!value) return null;
	if (/^\d+(\.\d+)?$/.test(value)) return `${value}px`;
	if (/^\d+(\.\d+)?(px|%|em|rem|vw)$/i.test(value)) return value;
	return null;
}
