# @sheavly/pdf

Attachment type for PDF files: the document's text is extracted in an isolated worker thread and shown to the model as text.

`createPdfExtension()` contributes one attachment type, `pdf.document`, for `application/pdf`.
`inspect` checks the bytes without parsing them (the `%PDF-` header, a `%%EOF` marker, no
`/Encrypt`) and keeps the version; `toText` extracts the text in a `worker_thread` of its own with a
heap limit and a deadline, page by page under `--- page N of M ---` markers, and the core caps,
cleans, neutralizes and pages that text. A scanned PDF with no text layer says so; there is no OCR,
no page image and no password support. It needs no service, grant, tool or setting. Its one
third-party dependency is [`unpdf`](https://github.com/unjs/unpdf) (MIT, a serverless build of
Mozilla's PDF.js, which is Apache-2.0), pinned exactly; the design records why.

```ts
import { createPdfExtension } from '@sheavly/pdf/pdf/pdf.helper';

const extensions = [createPdfExtension()];
```

| Module | What it holds                                                                                                                                                                                                                 |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pdf/` | `createPdfExtension`: the extension that contributes `pdf.document`; `pdfType`: the type over a worker pool and a text cache; `pdf-extract-worker.helper`: the worker's entry, started by the pool and never imported by code |

## Docs

- [Design](docs/design.md): the library decision and its licenses, the threat model, the isolation design, the limits, and what is deliberately not done.
