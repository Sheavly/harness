# @sheavly/text-files

Attachment type for text and data files: plain text, Markdown, CSV, TSV, JSON and NDJSON, checked as strict UTF-8 and shown to the model as text.

`createTextFilesExtension()` contributes one attachment type, `text-files.text`, for plain text,
Markdown, CSV, TSV, JSON and NDJSON (`text/plain`, `text/markdown`, `text/csv`,
`text/tab-separated-values`, `application/json`, `application/x-ndjson`). It checks that the bytes
are strict UTF-8 text of the kind the media type says (`inspect`), keeps a few facts (encoding,
characters, lines, records, columns) and gives the model the file's text (`toText`); the core caps,
cleans, neutralizes and pages that text. HTML, SVG, XML and UTF-16 are not taken (see the design).
It needs no service, grant, tool or setting and has no third-party dependency.

```ts
import { createTextFilesExtension } from '@sheavly/text-files/text-files/text-files.helper';

const extensions = [createTextFilesExtension()];
```

| Module        | What it holds                                                                |
| ------------- | ---------------------------------------------------------------------------- |
| `text-files/` | `createTextFilesExtension`: the extension that contributes `text-files.text` |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
