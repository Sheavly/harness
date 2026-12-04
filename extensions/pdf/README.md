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

Worker threads bound the cost of a parse but are **not a sandbox** (same filesystem, network and
rights as the process); the design says what mitigates that and what a production deployment
should add.

A server makes ONE reader at process level and passes it to every run, so the whole process runs at
most 2 parse workers and shares one cache; the app closes it when it stops. With no `reader` the
extension makes its own (for a test or an app with one run) and closes it when the run ends:

```ts
import { createPdfExtension, createPdfReader } from '@sheavly/pdf/pdf/pdf.helper';

const reader = createPdfReader(); // once per process; `await reader.close()` at shutdown
const extensions = [createPdfExtension({ reader })];
const standalone = [createPdfExtension()];
```

| Module | What it holds                                                                                                                                                                                                                                                          |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pdf/` | `createPdfExtension`: the extension that contributes `pdf.document`; `createPdfReader`: the process's shared worker pool and cache; `pdfType`: the type over a reader; `pdf-extract-worker.helper`: the worker's entry, started by the pool and never imported by code |

## Docs

- [Design](docs/design.md): the library decision and its licenses, the threat model, the isolation design, the limits, and what is deliberately not done.
