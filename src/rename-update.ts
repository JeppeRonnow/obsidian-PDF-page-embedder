import { Notice, TFile } from "obsidian";
import type PDFPageEmbedderPlugin from "./main";
import { relinkBlocks } from "./embed-blocks";

/**
 * Obsidian updates [[links]] when a file is renamed, but not text inside
 * code blocks. Point pdf-page blocks that used the old name at the new one.
 */
export async function updateEmbedsAfterRename(
	plugin: PDFPageEmbedderPlugin,
	file: TFile,
	oldPath: string,
) {
	const app = plugin.app;
	const oldName = oldPath.split("/").pop() ?? oldPath;

	let embeds = 0;
	let notes = 0;
	for (const note of app.vault.getMarkdownFiles()) {
		const content = await app.vault.cachedRead(note);
		if (!content.includes(oldName)) continue;

		// A link used the old file if it named it (by name or path) and no
		// longer resolves; one that still resolves points at another PDF
		const isOldFile = (filename: string) => {
			const matches =
				filename === oldPath ||
				filename === oldName ||
				oldPath.endsWith(`/${filename}`);
			return matches && app.metadataCache.getFirstLinkpathDest(filename, note.path) === null;
		};
		const newLink = app.metadataCache.fileToLinktext(file, note.path);

		let changed = 0;
		await app.vault.process(note, (data) => {
			const result = relinkBlocks(data, isOldFile, newLink);
			changed = result.count;
			return result.text;
		});
		if (changed > 0) {
			embeds += changed;
			notes++;
		}
	}

	if (embeds > 0) {
		new Notice(
			`Updated ${embeds} PDF embed${embeds === 1 ? "" : "s"} in ${notes} note${notes === 1 ? "" : "s"} after renaming ${oldName}`,
		);
	}
}
