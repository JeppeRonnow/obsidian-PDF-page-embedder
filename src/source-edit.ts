import {
	App,
	MarkdownPostProcessorContext,
	MarkdownView,
	Notice,
	TFile,
} from "obsidian";

/**
 * Transform the lines of a pdf-page code block (fences included).
 * Return the replacement text, "" to delete the block, or null to abort.
 */
export type BlockTransform = (blockLines: string[]) => string | null;

function isPdfPageFence(line: string | undefined): boolean {
	if (line === undefined) return false;
	const trimmed = line.trim();
	return (
		(trimmed.startsWith("```") || trimmed.startsWith("~~~")) &&
		trimmed.includes("pdf-page")
	);
}

/**
 * Edit the source of the code block that rendered `el`. Works whether the
 * note is open in source/live preview (any pane), reading view, or not open.
 */
export async function editEmbedSource(
	app: App,
	ctx: MarkdownPostProcessorContext,
	el: HTMLElement,
	transform: BlockTransform,
): Promise<boolean> {
	const sectionInfo = ctx.getSectionInfo(el);
	if (!sectionInfo) {
		new Notice("Could not locate the embed in the note");
		return false;
	}
	const { lineStart, lineEnd } = sectionInfo;

	// Prefer an open editor for this note so undo and cursor keep working
	const view = app.workspace
		.getLeavesOfType("markdown")
		.map((leaf) => leaf.view)
		.find(
			(v): v is MarkdownView =>
				v instanceof MarkdownView &&
				v.file?.path === ctx.sourcePath &&
				v.getMode() === "source",
		);

	if (view) {
		const editor = view.editor;
		if (lineEnd >= editor.lineCount() || !isPdfPageFence(editor.getLine(lineStart))) {
			new Notice("The embed moved in the note. Try again.");
			return false;
		}
		const lines: string[] = [];
		for (let i = lineStart; i <= lineEnd; i++) lines.push(editor.getLine(i));
		const result = transform(lines);
		if (result === null) return false;

		if (result === "") {
			// Delete the block and the newline after it
			const to =
				lineEnd + 1 < editor.lineCount()
					? { line: lineEnd + 1, ch: 0 }
					: { line: lineEnd, ch: editor.getLine(lineEnd).length };
			editor.replaceRange("", { line: lineStart, ch: 0 }, to);
		} else {
			editor.replaceRange(
				result,
				{ line: lineStart, ch: 0 },
				{ line: lineEnd, ch: editor.getLine(lineEnd).length },
			);
		}
		return true;
	}

	// Reading view or note not open in an editor: edit the file directly
	const file = app.vault.getAbstractFileByPath(ctx.sourcePath);
	if (!(file instanceof TFile)) {
		new Notice("Could not find the note file");
		return false;
	}

	let changed = false;
	let moved = false;
	await app.vault.process(file, (data) => {
		const lines = data.split("\n");
		if (lineEnd >= lines.length || !isPdfPageFence(lines[lineStart])) {
			moved = true;
			return data;
		}
		const result = transform(lines.slice(lineStart, lineEnd + 1));
		if (result === null) return data;
		changed = true;
		if (result === "") {
			lines.splice(lineStart, lineEnd - lineStart + 1);
		} else {
			lines.splice(lineStart, lineEnd - lineStart + 1, ...result.split("\n"));
		}
		return lines.join("\n");
	});

	if (moved) new Notice("The embed moved in the note. Try again.");
	return changed;
}
