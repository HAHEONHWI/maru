# 0032. PDF.js renders PDFs in the app

- Status: accepted
- Date: 2026-12-06
- Issue: #1460
- Related: spec [0061](../specs/0061-file-pane.md)

## Context

PDFs a bot sends open in the operating system. Opening them in a Maru pane needs a PDF renderer. Two were possible:

1. Chromium's built-in PDF viewer, loaded in a `<webview>` on a `maru-artifact://` URL. It needs plugins turned on for the guest, it loads its own extension pages that the artifact session's request filter blocks today, and Maru cannot turn off PDF JavaScript in it. It has no find box of its own, and its toolbar does not follow DESIGN.md.
2. PDF.js (`pdfjs-dist`, Apache-2.0, maintained by Mozilla). It renders in the renderer from bytes, runs document JavaScript only through a scripting sandbox Maru does not load, and its page viewer brings a text layer and a find controller.

## Decision

Use `pdfjs-dist` in the desktop renderer. Its worker is bundled with the app, and its CMaps, standard fonts, and image decoders are bundled as lazy chunks handed to it through `BinaryDataFactory`, so it fetches nothing. The PDF pane loads PDF.js only when a PDF opens.

## Consequences

- The renderer bundle gains about 2 MB of lazy chunks (worker, viewer, CMaps, fonts); the main bundle does not grow.
- The renderer CSP stays as it is.
- Links, forms, and printing are not available until the annotation layer is turned on with link handling that keeps navigation in Maru.
- `pdfjs-dist` lists `@napi-rs/canvas` as an optional dependency for Node. The app ships only the bundled `out/` folder, so it is not packaged.
