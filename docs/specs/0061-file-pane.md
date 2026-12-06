# 0061. Files open in a Maru pane, PDF first

- Status: accepted (with first implementation)
- Milestone: after M2
- Issue: #1460
- Related: [ADR 0032](../adr/0032-pdfjs-for-in-app-pdf.md), spec [0051](0051-large-attachments.md) (large attachments), #654 (Markdown and SVG artifacts)

## Goal

A file in chat that is not an image, Markdown, HTML, or SVG opens in the operating system today, so a PDF a bot sends with `maru send --file` leaves the app. Such a file opens in a side pane inside Maru instead. PDF comes first: pages, zoom, and search in the document.

## User stories

- A bot sends `quarterly-report.pdf`. I click the chip, and the PDF opens in a pane beside the chat. I page through it, zoom with the trackpad, and find "revenue" on page 4.
- A bot sends `run.log`, `config.yaml`, or `script.py`. It opens as read-only text with line numbers and syntax colors, and I can copy it.
- A bot sends `orders.csv`. It opens as a table with a sticky header.
- A bot sends `site-backup.zip`. The pane shows a file card with its name, type, and size, and one button opens it in the default app.
- From any of these panes, Save as… and Open in default app are one click away.

## Scope / non-goals

| In (first PR) | Later |
| --- | --- |
| PDF with pages, page count, zoom (buttons, `⌘+`/`⌘-`/`⌘0`, pinch and `⌘`/Ctrl+wheel), find with match count | PDF links, forms, outline, thumbnails, printing |
| Plain text and code, read-only CodeMirror, syntax by file name | Editing |
| CSV and TSV as a table (first 1,000 rows) | Sorting and filtering |
| JSON pretty-printed (invalid JSON shown as text) | A tree view |
| Unknown types and files above the preview limit: the file card | Audio and video with native controls |
| Toolbar: name, kind, size, Copy text (text kinds), Save as…, Open in default app | Show in Finder (only local files have a path), HWP/HWPX/DOCX/XLSX/PPTX through the server's extracted text (`maru doc text`) |
| Chat attachments sent through Maru Server | The Library tab, and opening a file sent in this moment automatically |

## Design

### Which files open in the pane

A chat attachment whose ref is Maru Server media (`media://<64 hex>`) and that is not an image or an artifact (HTML, Markdown, SVG) opens in the pane. Images keep the lightbox and artifacts keep their own pane. A file known only by a local path keeps opening in the default app, since the pane serves only the media store.

`filePreviewKindOf` in `shared/file-preview.ts` picks the view from the MIME type and the file name: `pdf`, `csv` (CSV, TSV), `json`, `text` (`text/*`, common code and config extensions), or `none`. Above 64 MiB for a PDF, or 5 MiB for the text kinds, the pane shows the file card instead.

### Pane

The pane is an artifact pane with the ref `attachment:<media id>?name=…&type=…&size=…`, so it is restored with the layout and its tab shows the file name. Opening the same media id again focuses the open pane. An older app that does not know the ref shows its "document missing" line.

The renderer asks main for the bytes with `artifacts:read-bytes(mediaId, maxBytes)`. Main accepts only a 64-hex media id from the app window (not from a webview), resolves it through the media store cache (the same path as `maru-artifact://`), checks the size on disk before reading, and caps `maxBytes` at 64 MiB. The renderer never gets a path or a URL, and no remote URL is ever loaded.

### PDF

PDF.js (`pdfjs-dist`, [ADR 0032](../adr/0032-pdfjs-for-in-app-pdf.md)) renders the pages in the renderer with its page viewer, text layer, and find controller. Its worker is bundled as a module worker from the app's own files, so the renderer CSP (`script-src 'self'`) is unchanged. CMaps (needed for Korean, Japanese, and Chinese PDFs), the standard fonts, and the JPEG 2000 and JBIG2 decoders are bundled as lazily loaded chunks and handed to PDF.js through its `BinaryDataFactory`, so nothing is fetched at run time.

PDF scripts never run: PDF.js runs document JavaScript only through its scripting sandbox, which the pane does not load, and `isEvalSupported` is off. The annotation layer is off, so links and forms are not live; XFA is off.

Zoom fits the page width when the pane opens and when it resizes, until the person zooms. The range is 25% to 500%.

### Text, table, JSON, and the file card

Text and JSON use a read-only CodeMirror view with line numbers, the language from `@codemirror/language-data` by file name, and CodeMirror's own find panel (`⌘F`). CSV parsing follows RFC 4180 quoting; the tab is the delimiter for `.tsv` files or when the first line has more tabs than commas.

### Fake mode

With `?fake=1`, the pane reads fixed bytes from `renderer/artifacts/files/fixtures.ts` (a generated two-page PDF, a TypeScript file, a CSV, a JSON file, and a ZIP with no bytes), and `window.__maruDocuments.openFile(kind)` opens one. `npm run ui:audit` has `file-pane-pdf`, `file-pane-pdf-find`, `file-pane-text`, `file-pane-csv`, `file-pane-json`, and `file-pane-unknown`.

## Security & approvals

- Bytes come only from the media store by media id; the IPC refuses other ids and other senders.
- The renderer sandbox and CSP are unchanged. PDF.js runs in the app's own worker; it gets bytes, not URLs.
- No PDF JavaScript, forms, or links. Opening in the default app and saving go through the existing `local-files` IPC.

## Test plan

- `shared/file-preview.test.ts`: kind by MIME and name, size limits, ref round trip, refusing anything but a media id.
- `main/artifactIpc.test.ts`: `read-bytes` returns bytes, refuses a file above the limit before reading it, refuses other ids and webviews, passes on media store errors.
- `renderer/artifacts/files/FilePane.test.tsx`: text, table, JSON, file card, too large, read error, toolbar actions.
- `renderer/assistant/Attachments.test.tsx`: a server PDF opens a pane instead of the default app.
- `npm run ui:audit --only file-pane-…` in light and dark: the PDF renders its text layer and find highlights matches.

## Open questions

- Office files: the server's extracted text needs a desktop call that returns it for a media id. That is a protocol feature for spec 0048, so it waits for its own PR.
- Audio and video: `<audio>`/`<video>` need a media URL the renderer may load (`media-src`), which the CSP does not allow today.
