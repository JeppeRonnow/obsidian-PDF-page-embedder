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

const FONT_STYLE_ID = "pdf-report-fonts";

function fontFace(family: string, src: string, weight: string, style: string): string {
	return `@font-face {
	font-family: "${family}";
	src: url("${src}") format("woff2");
	font-weight: ${weight};
	font-style: ${style};
}`;
}

/** Add all report fonts to the document (no-op if already there). */
export function injectReportFonts(): HTMLStyleElement {
	const existing = document.getElementById(FONT_STYLE_ID);
	if (existing instanceof HTMLStyleElement) return existing;
	const style = document.head.createEl("style", { attr: { id: FONT_STYLE_ID } });
	style.textContent = [
		fontFace("Latin Modern Roman", lmRegular, "normal", "normal"),
		fontFace("Latin Modern Roman", lmBold, "bold", "normal"),
		fontFace("Latin Modern Roman", lmItalic, "normal", "italic"),
		fontFace("Latin Modern Roman", lmBoldItalic, "bold", "italic"),
		fontFace("Report Libertinus Serif", libRegular, "normal", "normal"),
		fontFace("Report Libertinus Serif", libBold, "bold", "normal"),
		fontFace("Report Libertinus Serif", libItalic, "normal", "italic"),
		fontFace("Report Libertinus Serif", libBoldItalic, "bold", "italic"),
		fontFace("Report Libertinus Sans", libSansBold, "bold", "normal"),
		fontFace("Report XCharter", xcRegular, "normal", "normal"),
		fontFace("Report XCharter", xcBold, "bold", "normal"),
		fontFace("Report XCharter", xcItalic, "normal", "italic"),
		fontFace("Report XCharter", xcBoldItalic, "bold", "italic"),
	].join("\n");
	return style;
}

/**
 * Make sure the chosen preset's fonts are decoded before printing, so the
 * PDF isn't typeset in a fallback font.
 */
export async function loadReportFonts(font: ReportFont): Promise<void> {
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
