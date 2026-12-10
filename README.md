# PDF Page Embedder

Quickly embed all pages of a PDF file as individual page references in your Obsidian notes.

![Demo](demo.gif)

## Features

- Embed one page, a range, or a whole PDF from one command
- Visual page picker: choose pages from a thumbnail grid (shift-click for ranges)
- Insert the page you're reading: while a PDF is open, one click puts that page into your last note
- Fast, clean single-page rendering — no scrolling, no UI clutter
- Page rotation support (90°, 180°, 270°)
- Alignment options (left, center, right)
- Copy text from embedded PDF pages
- Optional page number display
- Double-click to open PDF at specific page

## Usage

1. Open a markdown note where you want to embed PDF pages
2. Run a command from the command palette (Ctrl/Cmd + P)
3. Select a PDF from the list (sorted by most recent)
4. Pages will be inserted at your cursor position

### Commands

| Command | What it does |
| --- | --- |
| Embed all pages of a PDF | Every page of the chosen PDF |
| Embed PDF pages… | Type `1-5, 8, 12-` (empty = all), or click **Pick visually…** |
| Embed single PDF page | One page by number |
| Embed PDF pages (visual picker) | Thumbnail grid with width, rotation and alignment options |
| Insert current PDF page into note | From an open PDF, into one of your last 4 notes |
| Fix broken PDF links in this note | Point embeds of a missing PDF at another file |
| Export note as report PDF | Typeset the note as a report, with live preview |

### Settings

- **Embeds**: render quality, selectable text, page number under each page
- **Clicking**: double-click opens the PDF at the page, optional hover animation
- **Inserting**: insert as plugin embeds or Obsidian embeds; update embeds automatically when a PDF is renamed or moved
- **Report export**: default font, paper, font size, and whether `---` starts a new page

### Visual page picker

Run **Embed PDF pages (visual picker)**, or click **Pick visually…** in the single-page and page-range dialogs. Click thumbnails to select pages, shift-click to select a range, then click **Insert**.

### Insert from the PDF viewer

Open a note, then open a PDF and scroll to the page you want. Click the **Insert current page into note** button in the PDF view's header, or run the command of the same name. The page is inserted at the cursor in the note you were last in.

### Export a note as a report PDF

Run **Export note as report PDF** or right-click a note → **Export as report PDF**. A dialog shows a live preview of the exact PDF, with options for:

- Title block (title, author, date, abstract — prefilled from frontmatter `title`, `author`, `date`, `abstract`)
- Numbered headings (1, 1.1, 1.1.1) and a table of contents
- Figure captions under embedded PDF pages
- Page numbers, A4 or Letter, 10/11/12 pt

Choose a Modern (Libertinus), Classic LaTeX (Latin Modern) or Charter font. `\newpage` on its own line starts a new page, and so does `---` unless you turn that off. The PDF is saved next to the note as `Note name.pdf`. Math, code blocks, tables and all PDF page embeds (including native `![[file.pdf#page=N]]` embeds) are included.

### Find text in embedded pages

Press Ctrl/Cmd + F as usual. In reading view, Obsidian's search finds text inside embedded pages directly. In editing mode, a row under the search bar shows how many matches are in embedded PDF pages; use its arrows to jump between them. Matches are highlighted on the page (needs **Selectable text** turned on).

### Right-click menu

Right-click an embedded page for previous/next page, copy as image, copy text, open in a new tab, or delete the embed. These work in live preview, reading view, and split panes.

### Syntax

By default, uses a custom code block with fast rendering:
````markdown
```pdf-page
your-pdf.pdf#1
```
```pdf-page
your-pdf.pdf#2
```
````

Customize width, rotation, and alignment per page:
````markdown
```pdf-page
your-pdf.pdf#5|width:100%|center
```
```pdf-page
your-pdf.pdf#10|width:600px|rotate:90|right
```
````

**Parameters:** `width` (e.g. `100%`, `600px`), `rotate` (`90`, `180`, `270`), `center`, `right` (default is left-aligned).

Multi-line format is also supported:
````markdown
```pdf-page
file: your-pdf.pdf
page: 5
width: 100%
rotate: 90
align: center
```
````

## Installation

1. Download the latest release from GitHub
2. Extract the files to your vault's `.obsidian/plugins/pdf-page-embedder/` folder
3. Reload Obsidian
4. Enable the plugin in **Settings → Community Plugins**

## License

MIT License. The bundled Latin Modern fonts are distributed under the GUST Font License (`assets/fonts/GUST-FONT-LICENSE.txt`).
