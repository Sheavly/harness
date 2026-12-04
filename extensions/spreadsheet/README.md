# @sheavly/spreadsheet

Attachment type for Excel workbooks (.xlsx): the cell contents are read by a strictly bounded purpose-built OOXML reader in an isolated worker thread and shown to the model as text.

`createSpreadsheetExtension()` contributes one attachment type, `spreadsheet.workbook`, for
`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (`.xlsx`). `inspect` reads the
zip's directory without inflating it (bounded: entries, names, declared sizes, ratios, encryption,
zip64, overlapping parts) and requires `[Content_Types].xml` and `xl/workbook.xml`, so a Word or
PowerPoint file labelled `.xlsx` is refused; `toText` reads the workbook in a worker thread with a
heap limit and a deadline: a header line with the sheet count, then each sheet under
`--- sheet 1 of 3: "Name" ---` and its rows as tab-separated cells, the cached values of formulas
(never evaluated), dates as ISO. The core caps, cleans, neutralizes and pages that text. Plain CSV
and TSV are `text-files`' (not duplicated here); legacy `.xls`, `.xlsm` (macros are never run or
shown) and `.ods` are not taken. It needs no service, grant, tool or setting and **no third-party
dependency**: the zip directory and the XML are read by about 1,500 lines (comments included) of
bounded code over `node:zlib`, and the design records why a library was not chosen.

A server makes ONE reader at process level, over the process's one `WorkerPool`
(`@sheavly/worker-pool`, shared with the PDF reader), and passes it to every run; the app closes
the pool when it stops. With no `reader` the extension makes its own and closes it when the run
ends:

```ts
import {
  createSpreadsheetExtension,
  createSpreadsheetReader,
} from '@sheavly/spreadsheet/spreadsheet/spreadsheet.helper';

const reader = createSpreadsheetReader({ pool }); // once per process, over the shared pool
const extensions = [createSpreadsheetExtension({ reader })];
const standalone = [createSpreadsheetExtension()];
```

| Module         | What it holds                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `spreadsheet/` | `createSpreadsheetExtension`: the extension that contributes `spreadsheet.workbook`; `createSpreadsheetReader`: the reader over a shared pool and its cache; `spreadsheetType`: the type over a reader; `spreadsheet-read-worker.helper`: the worker's entry, started by the pool and never imported by code (it and the `*.utils.ts` it runs import each other with their `.ts` name, see the design) |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
