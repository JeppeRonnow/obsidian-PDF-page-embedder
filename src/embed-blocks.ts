import { parsePDFPageBlock } from "./renderer";

/** A fenced pdf-page block found in a note. Lines are 0-based and inclusive. */
export interface PdfPageBlock {
	startLine: number; // the opening ``` line
	endLine: number; // the closing ``` line
	/** The block's content, without the fences. */
	source: string;
}

const OPEN_FENCE = /^\s*(`{3,}|~{3,})\s*pdf-page\s*$/;

function isClosingFence(line: string, fence: string): boolean {
	const match = line.match(/^\s*(`{3,}|~{3,})\s*$/);
	return !!match && match[1][0] === fence[0] && match[1].length >= fence.length;
}

/** All pdf-page blocks in a list of lines. */
export function findPdfPageBlocks(lines: string[]): PdfPageBlock[] {
	const blocks: PdfPageBlock[] = [];
	let otherFence: string | null = null;
	for (let i = 0; i < lines.length; i++) {
		const line = lines[i];
		if (otherFence) {
			if (isClosingFence(line, otherFence)) otherFence = null;
			continue;
		}
		const open = line.match(OPEN_FENCE);
		if (open) {
			const fence = open[1];
			let end = i + 1;
			while (end < lines.length && !isClosingFence(lines[end], fence)) end++;
			if (end >= lines.length) break; // unclosed block
			blocks.push({
				startLine: i,
				endLine: end,
				source: lines.slice(i + 1, end).join("\n"),
			});
			i = end;
			continue;
		}
		// Skip other code blocks so their contents are never touched
		const otherOpen = line.match(/^\s*(`{3,}|~{3,})/);
		if (otherOpen) otherFence = otherOpen[1];
	}
	return blocks;
}

/** Filename and page of a block, or null if it can't be parsed. */
export function parseBlock(block: PdfPageBlock) {
	return parsePDFPageBlock(block.source);
}

/**
 * Change the page number in a block's text (fences included or not).
 * Returns null if no page number was found.
 */
export function replacePageInBlock(text: string, newPage: number): string | null {
	// Simple format: filename.pdf#5 or filename.pdf#5|width:100%
	let updated = text.replace(/^(.+\.pdf)#\d+(.*)$/im, `$1#${newPage}$2`);
	// Multi-line format: page: 5
	updated = updated.replace(/^(\s*page:\s*)\d+\s*$/im, `$1${newPage}`);
	return updated === text ? null : updated;
}

/**
 * Parse a page list like "1-5, 8, 12-" (12- means to the last page).
 * Returns the sorted, de-duplicated pages, or an error message.
 */
export function parsePageSpec(
	spec: string,
	pageCount: number,
): { pages: number[] } | { error: string } {
	const pages = new Set<number>();
	const parts = spec
		.split(/[,;\s]+/)
		.map((p) => p.trim())
		.filter(Boolean);
	if (parts.length === 0) return { error: "Enter pages, for example 1-5, 8, 12-" };

	for (const part of parts) {
		const range = part.match(/^(\d*)\s*[-–]\s*(\d*)$/);
		const single = part.match(/^(\d+)$/);
		let from: number;
		let to: number;
		if (single) {
			from = to = Number(single[1]);
		} else if (range && (range[1] || range[2])) {
			from = range[1] ? Number(range[1]) : 1;
			to = range[2] ? Number(range[2]) : pageCount;
		} else {
			return { error: `"${part}" isn't a page or a range like 3-7` };
		}
		if (from < 1 || to > pageCount || from > to) {
			return { error: `"${part}" is outside pages 1–${pageCount}` };
		}
		for (let p = from; p <= to; p++) pages.add(p);
	}
	return { pages: [...pages].sort((a, b) => a - b) };
}

/** Rewrite every pdf-page block in a note; `transform` returns null to keep one as is. */
function mapBlocks(
	markdown: string,
	transform: (block: PdfPageBlock) => string | null,
): { text: string; count: number } {
	const lines = markdown.split("\n");
	const blocks = findPdfPageBlocks(lines);
	let count = 0;
	// Work backwards so earlier line numbers stay valid
	for (const block of blocks.reverse()) {
		const replacement = transform(block);
		if (replacement === null) continue;
		lines.splice(
			block.startLine,
			block.endLine - block.startLine + 1,
			...replacement.split("\n"),
		);
		count++;
	}
	return { text: lines.join("\n"), count };
}

/**
 * Point every pdf-page block whose file matches `isOldFile` at `newLink`.
 * Keeps page numbers and all options.
 */
export function relinkBlocks(
	markdown: string,
	isOldFile: (filename: string) => boolean,
	newLink: string,
): { text: string; count: number } {
	return mapBlocks(markdown, (block) => {
		const parsed = parseBlock(block);
		if (!parsed || !isOldFile(parsed.filename)) return null;
		const lines = markdown.split("\n").slice(block.startLine, block.endLine + 1);
		const body = lines
			.slice(1, -1)
			.map((line) => {
				const simple = line.match(/^(\s*)(.+\.pdf)(#\d+.*)$/i);
				if (simple && simple[2].trim() === parsed.filename) {
					return `${simple[1]}${newLink}${simple[3]}`;
				}
				const multi = line.match(/^(\s*file:\s*)(.+\.pdf)\s*$/i);
				if (multi) return `${multi[1]}${newLink}`;
				return line;
			});
		return [lines[0], ...body, lines[lines.length - 1]].join("\n");
	});
}
