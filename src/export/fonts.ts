// Fonts bundled for the report export (licences in assets/fonts/):
// - Latin Modern Roman: GUST Font License
// - Libertinus Serif / Sans: SIL Open Font License
// - XCharter: Bitstream Charter free licence
import lmRegular from "../../assets/fonts/lmroman10-regular.woff2";
import lmBold from "../../assets/fonts/lmroman10-bold.woff2";
import lmItalic from "../../assets/fonts/lmroman10-italic.woff2";
import lmBoldItalic from "../../assets/fonts/lmroman10-bolditalic.woff2";
import libRegular from "../../assets/fonts/libertinus-serif-regular.woff2";
import libBold from "../../assets/fonts/libertinus-serif-bold.woff2";
import libItalic from "../../assets/fonts/libertinus-serif-italic.woff2";
import libBoldItalic from "../../assets/fonts/libertinus-serif-bolditalic.woff2";
import libSansBold from "../../assets/fonts/libertinus-sans-bold.woff2";
import xcRegular from "../../assets/fonts/xcharter-regular.woff2";
import xcBold from "../../assets/fonts/xcharter-bold.woff2";
import xcItalic from "../../assets/fonts/xcharter-italic.woff2";
import xcBoldItalic from "../../assets/fonts/xcharter-bolditalic.woff2";

export type ReportFont = "modern" | "classic" | "charter";

/** Shown in the export dialog's Font dropdown, in this order. */
export const REPORT_FONTS: Record<ReportFont, string> = {
	modern: "Modern (Libertinus, sans headings)",
	classic: "Classic LaTeX (Latin Modern)",
	charter: "Charter",
};

/** The family each preset uses for body text, used to preload it. */
const BODY_FAMILY: Record<ReportFont, string> = {
	modern: "Report Libertinus Serif",
	classic: "Latin Modern Roman",
	charter: "Report XCharter",
};

const HEADING_FAMILY: Record<ReportFont, string> = {
	modern: "Report Libertinus Sans",
	classic: "Latin Modern Roman",
	charter: "Report XCharter",
};

type FontDef = [family: string, src: string, weight: string, style: string];

const FONT_DEFS: FontDef[] = [
	["Latin Modern Roman", lmRegular, "normal", "normal"],
	["Latin Modern Roman", lmBold, "bold", "normal"],
	["Latin Modern Roman", lmItalic, "normal", "italic"],
	["Latin Modern Roman", lmBoldItalic, "bold", "italic"],
	["Report Libertinus Serif", libRegular, "normal", "normal"],
	["Report Libertinus Serif", libBold, "bold", "normal"],
	["Report Libertinus Serif", libItalic, "normal", "italic"],
	["Report Libertinus Serif", libBoldItalic, "bold", "italic"],
	["Report Libertinus Sans", libSansBold, "bold", "normal"],
	["Report XCharter", xcRegular, "normal", "normal"],
	["Report XCharter", xcBold, "bold", "normal"],
	["Report XCharter", xcItalic, "normal", "italic"],
	["Report XCharter", xcBoldItalic, "bold", "italic"],
];

let registered: FontFace[] | null = null;

/** Register the report fonts with the document (once). */
export function registerReportFonts() {
	if (registered) return;
	registered = FONT_DEFS.map(([family, src, weight, style]) => {
		const face = new FontFace(family, `url("${src}") format("woff2")`, { weight, style });
		document.fonts.add(face);
		return face;
	});
}

/** Remove the report fonts again (plugin unload). */
export function unregisterReportFonts() {
	for (const face of registered ?? []) document.fonts.delete(face);
	registered = null;
}

/**
 * Make sure the chosen preset's fonts are decoded before printing, so the
 * PDF isn't typeset in a fallback font.
 */
export async function loadReportFonts(font: ReportFont): Promise<void> {
	registerReportFonts();
	const body = BODY_FAMILY[font];
	const heading = HEADING_FAMILY[font];
	try {
		await Promise.all([
			document.fonts.load(`11pt "${body}"`),
			document.fonts.load(`bold 11pt "${body}"`),
			document.fonts.load(`italic 11pt "${body}"`),
			document.fonts.load(`italic bold 11pt "${body}"`),
			document.fonts.load(`bold 11pt "${heading}"`),
		]);
	} catch {
		// Fall back to the serif stack in CSS
	}
}
