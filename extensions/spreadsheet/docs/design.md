# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## What it takes

One attachment type, `spreadsheet.workbook`, for
`application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` (`.xlsx`). Its text form is the
workbook's cell contents; nothing is rendered or evaluated.

- **Not taken, on purpose.** Legacy binary `.xls` (`application/vnd.ms-excel`): an OLE2 compound
  file and the BIFF record parsers behind it are an old, large parser surface with a long CVE
  history, and no bounded reader of it is small. `.xlsm` (`application/vnd.ms-excel.sheet.macroEnabled.12`):
  the format is the same zip, but accepting it says "this run reads macro workbooks", and nothing
  here needs it; a macro is never run or shown either way (an `.xlsx` that carries a
  `vbaProject.bin` is read like any other: the part is a zip entry nothing opens). `.ods`: another
  XML dialect, a second reader to bound and test for no demand. Plain CSV and TSV are `text-files`'
  and are not duplicated. Each is a new type or a new media type in the table, not a change here.
- **`inspect`** (synchronous, no signal: the core's contract) reads the zip's **directory** and
  inflates at most one small part. It needs the zip signature at byte 0, an end record whose comment
  reaches the end of the file, and every central entry (names, methods, compressed and declared
  sizes, flags), each checked against the local header it points at, and refuses: encryption (flag
  bit 0 or 6), zip64 and several disks (nothing here can bound them), a method that is not stored
  or deflate, more than 1,000 entries, a name that is not a plain path (`..`, absolute, backslash,
  drive, control character, longer than 512 bytes, or repeated), a local header that names another
  file than the directory does, parts that overlap or whose data reaches into the directory (the
  overlapping zip bomb), a part that declares more than 64 MiB, all parts together more than 256
  MiB, and a part over 1 MiB that declares more than 200 times its stored size. It requires
  `[Content_Types].xml` and `xl/workbook.xml`, so a Word or PowerPoint file labelled `.xlsx` is
  refused with a fixed message. The facts are `entries` and, when `xl/workbook.xml` declares at
  most 32 KiB (inflated under its declared size, like every inflate), `sheets`. A `<!DOCTYPE` in
  that part is refused here too. The messages are fixed text: nothing the file said reaches the
  person who uploaded it.
- **`toText`** gives a header line, `Excel workbook, sheet count: 3.`, then for each sheet in the
  order the workbook lists them a marker line, `--- sheet 1 of 3: "Name" ---`, and its rows as
  tab-separated cells (the first row with something in it is normally the header; there is no row
  numbering, empty rows are left out and empty cells between kept ones stay as empty fields). The
  name is cleaned as a cell's text is (below: every line separator and control character becomes a
  space), cut to 64 characters and then JSON-quoted, so a quote, a backslash or a line break (U+0085,
  U+2028 and U+2029 too, which JSON leaves raw and the core takes for line ends) in an untrusted
  name cannot end its line or forge a marker, in a shown sheet's marker or a hidden one's. A hidden sheet (`hidden` or `veryHidden`)
  is one line saying so and none of its cells is read.
- **Cell values** are what the workbook cached: a number as stored (`1E+21`, `-0` and
  `0.30000000000000004` read as written, never reprinted), a string (shared, inline or rich text
  joined, the phonetic guide `rPh` left out), `TRUE`/`FALSE`, an error as Excel writes it
  (`#N/A`). **A formula is never evaluated**: a cell with a cached value shows it, and one with
  none (a workbook written by a script that never calculated it) shows the formula as text with a
  leading `=` (`=SUM(A2:A3)`). That text goes to a model, never to Excel, so a CSV-injection prefix
  such as `=cmd|' /C calc'!A0` is only text here and is not neutralized or rewritten; it stays
  visible and the core neutralizes tags and hidden characters as for any file. A hyperlink is its
  cell's text; external links, data connections, queries, defined names, charts, images, pivot
  tables and comments are never read, and nothing is fetched. A merged range is its top-left cell
  (the other cells of the range are empty in the file) and the merge list is not read.
- **Dates** are ISO text when a cell's number format is a date: `2023-03-15`, with the time when
  there is one (`2023-03-15T18:00:00`), or the time alone below one day. The built-in date format
  ids (14 to 22, 27 to 36, 45 to 47, 50 to 58) and a custom code that has a year, month, day, hour
  or second letter outside quotes, brackets and backslash escapes in its first section count as
  dates; the 1900 system keeps Excel's phantom 29 February 1900 (serial 60) and the 1904 system is
  honoured (`workbookPr date1904`). A number outside Excel's range (negative, past the year 9999)
  or with a date format whose serial is not a date shows as stored. The limits: `m` alone is a
  month or a minute and counts as a date, a date letter only in a later section does not, locale
  or calendar variants beyond the built-in ids are not known, and the arithmetic is integer
  (`civil_from_days`), never `Date` or a clock.
- **Every cell is one field of one line**: line breaks, tabs and the other separators in a cell
  become a single space (one rule, `CELL_WHITESPACE_PATTERN`, for cells and sheet names: every
  control character C0, DEL and C1, U+2028 and U+2029, the bidirectional controls U+202A to U+202E
  and U+2066 to U+2069, the tag characters, and the characters of no width U+200B, U+200E, U+200F,
  U+2060 and U+FEFF; U+200C and U+200D stay, since scripts and emoji sequences use them), a cell is cut at 2,000 characters with an ellipsis in the last place, and
  a line that starts the way a line of ours does (`---`, also after tabs or spaces) is indented by
  two spaces, so no cell or name can pass for a marker or a note.
- **Caps.** At most 50 sheets, 10,000 rows and 200 columns per sheet, 2,000 characters per cell,
  and `SPREADSHEET_TEXT_MAX_CHARS + 1` characters in all, one past the core's
  `MAX_ATTACHMENT_TEXT_CHARS` (2,000,000), so the core sees a longer text and writes its cut note
  (a test presents a workbook larger than that through the real core). The text says what it
  left out: `--- 4 more rows and 12 more columns not shown (limits: …) ---` after a sheet, `--- 2
more sheets are not read (limit: 50) ---`, and a note when some shared strings were not kept.
  A sheet is read only as far as it shows rows, and the work of reading is capped (see "The work
  of a read"): when a cap stops a sheet its text ends with `--- the rest of this sheet is not
shown: it is larger than the limits allow ---`, which is partial text, not a failure.
- **Failure.** A workbook that passes `inspect` and that the reader refuses (an XML document with
  a DOCTYPE, nesting or a tag past the bounds, a part in UTF-16 or with NUL bytes, a part that
  inflates past its declared size or past the worker's inflate budget in a part the reader needs
  (the workbook, its relationships, the styles, the shared strings: read in part they would show
  the wrong strings or dates), a styles or workbook part cut by the scan budget) throws an `AttachmentError` with a fixed message (`Could not read this
workbook.`), cached as the file's verdict. A sheet whose part is missing, or inflates past its
  claim, is one marker line saying it could not be read, and the other sheets are shown. A
  failure that says nothing about the file (busy, the deadline, the memory limit, a worker that
  crashed) is the fixed text `This workbook could not be read right now; it will be tried again on
the next turn.`, never cached. No library or file text ever becomes a message or a `cause`.

## Library decision

The requirement: a complex file type lives in an extension, not the core, and a dependency's
license must be permissive (MIT, Apache-2.0, BSD, ISC); GPL, AGPL, LGPL, SSPL, commercial and
unknown are refused. Versions and trees were checked on the npm registry and in a scratch install
(`npm install --ignore-scripts`, `npm audit`), outside this repository.

| Candidate         | Version (checked) | License                            | Verdict                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ----------------- | ----------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `exceljs`         | 4.4.0             | MIT                                | **Refused.** 193 packages in its tree and 21.8 MB unpacked; the tree holds `jszip` 3.10.2 (`MIT OR GPL-3.0-or-later`: a choice the licence check would have to be told about), `buffers` 0.1.1 (no license field), `big-integer` (Unlicense), `chainsaw` (`MIT/X11`), `pako` (`MIT AND Zlib`) and `unzipper` 0.10, `archiver`, `fast-csv`, `tmp`, `uuid` 8: an installer for writing workbooks, of which we need a reader. `npm audit` reports 2 moderate advisories (`uuid`, GHSA-w5hq-g745-h8pq, reached through `exceljs`; the fix is a downgrade to 3.4.0). Last release 2024-12-20.     |
| `read-excel-file` | 9.3.20            | MIT                                | **Not chosen.** The tree is small and clean (7 packages: `saxen` 11.2.0, `fflate` 0.8.3, `worker-f`, `unzipper-esm`, `node-int64`, `graceful-fs`, all MIT or BlueOak; `npm audit` 0 vulnerabilities; no install script), has a Node entry and reads `.xlsx` only. But its README says it unpacks the archive "all at once" and returns every sheet as rows in memory: it has no bound on inflated size, rows, columns or cell length, no hidden-sheet handling and no way to stop early, and every bound this type needs would have to be written around it, after it has already allocated. |
| `xlsx` (SheetJS)  | 0.18.5 on npm     | Apache-2.0                         | **Refused.** The npm package is stale at 0.18.5 and carries known high-severity advisories (prototype pollution CVE-2023-30533, ReDoS CVE-2024-22363) that are fixed only in builds distributed from cdn.sheetjs.com, which npm does not serve. A dependency that cannot be updated through the lockfile is not one.                                                                                                                                                                                                                                                                         |
| `fflate` + reader | 0.8.3             | MIT, zero dependencies             | **Not needed.** A small unzip is exactly what is wanted, but Node ships one: `zlib.inflateRawSync` with `maxOutputLength` stops an inflate at a byte bound natively, and a ZIP central directory is a few hundred lines to read strictly.                                                                                                                                                                                                                                                                                                                                                    |
| **Own reader**    | no dependency     | Apache-2.0 (this repository's own) | **Chosen.** About 1,500 lines (comments included, in 16 small files) of bounded code over `node:zlib`, below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Why writing it is safer here than any of them.** The risks of a workbook are all about
unbounded work, and a library cannot be held to a bound it does not expose: a zip that inflates to
gibibytes, an XML document that expands entities, a `dimension` that claims the whole grid, five
million shared strings, a sheet of millions of empty cells. Each is a bound at one step (the
directory, the inflate, the XML scan, the shared strings, the sheet) and this reader has that step
under its own control and test: the directory is read without inflating and refused by size and
ratio; the inflate is held to the part's declared size (`maxOutputLength`), so a lie is refused and
never allocated; the XML scanner is a stream of events over bytes that never builds a tree, defines
no entity (a DOCTYPE or any declaration but a comment or CDATA is refused, so a billion laughs
cannot start), and bounds nesting, tag and text length and attributes; `dimension` is never read
and a cell is placed by its reference, so a cell at `XFD1048576` costs one cell. The price is code
to keep: the format subset it reads (workbook, relationships, shared strings, styles, sheet data)
is small and stable, and the tests build workbooks with a hand-written writer and attack them
(see "Tests"). The honest cost: a quirk of a real producer that Excel tolerates and this reader
does not (a part named by a relationship in an unusual form, UTF-16 XML) shows as a sheet that could
not be read or garbled text, never as a wrong value shown as right. `npm audit` of this repository
is unchanged: no package was added, and `scripts/licenses.mjs` needs no entry. The extension's
`package.json` has only workspace dependencies (`@sheavly/core`, `@sheavly/extension`,
`@sheavly/worker-pool`).

## Threat model

A workbook is a zip of XML parts, from a file a user (or a tool, or a model through `attach_file`)
supplied, and the core presents it on **every** model call.

| Risk                                                                   | Answer                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Zip bomb (a few KB that inflate to gibibytes)                          | `inspect` refuses a declared size or ratio past the bounds; a part that lies about its size is inflated under its declared size and refused, so it is never allocated (a 256 MiB stream declared as 1 KiB was measured stopped at the declared size; the worker's total is held to 128 MiB of parts).                   |
| Overlapping parts, a million entries, zip64, a name that is a path out | The directory is checked as a whole before anything is inflated: entry count, names, overlap, local header names; see "What it takes".                                                                                                                                                                                  |
| XML entity expansion (billion laughs), external entities, DTD          | No DOCTYPE, ENTITY or any declaration but a comment or CDATA is ever read (the scan is refused, the workbook is unreadable), and only the five predefined entities and numeric references are decoded; an unknown named entity stays as written. Nothing defines or expands an entity.                                  |
| A huge sparse sheet (`<dimension ref="A1:XFD1048576">`)                | `dimension` is never read, nothing is allocated by what the sheet claims: a cell is placed by its reference, kept in a small map for its row and dropped with the row.                                                                                                                                                  |
| Shared string explosion (millions of `<si>`)                           | The count the file states is never trusted: at most 1,000,000 strings and 16,000,000 characters are kept, the rest are not and their cells show empty with a note.                                                                                                                                                      |
| A sheet of millions of empty cells or rows                             | A sheet is read until it has the rows it may show and no further than 1,500,000 cells in all and the grid's 1,048,576 rows; past the rows the rest is counted as rows not shown, past the cells it is said to be not shown, and the sheets after are not read. Cells with nothing in them cost no more than their tags. |
| Tags that are no cells, or cells that can never be shown               | Everything the scanner visits is counted whether it is a cell or not: 3,000,000 pieces of markup and 32 MiB per sheet, 5,000,000 and 64 MiB per workbook, shared by every part; a cell past column 200, an empty cell, and the cells of a row past 200 cost no text work. See "The work of a read".                     |
| The parser loops or runs long                                          | A worker thread with a deadline (8 s, or what is left of a 9 s budget after the queue wait, both below the core's 10 s), terminated at the deadline; the event loop was never involved.                                                                                                                                 |
| It fills memory                                                        | `resourceLimits` on the worker (256 MiB old generation, 32 MiB young, 4 MiB stack); inflated bytes (outside the heap limit) are bounded per part (64 MiB) and in all (128 MiB) by the reader itself.                                                                                                                    |
| Many workbooks and PDFs at once                                        | At most 2 workers in the whole process, one shared pool for every format, a first-come queue of 16 that waits at most 5 s, then the retry note.                                                                                                                                                                         |
| The same workbook read on every call, or at once                       | A cache of the text by SHA-256 of the bytes, bounded; only what holds for the file is kept for good (text, `unreadable`), never a crash, and a deadline for 60 s only; concurrent requests for the same bytes share one read.                                                                                           |
| It lies to the parent                                                  | What the worker posts is checked (`parseWorkerOutput`): a shape that is not an answer, or a text past the cap, is `failed`, not kept.                                                                                                                                                                                   |
| It runs or fetches code                                                | Formulas are never evaluated, macros (`vbaProject.bin`) are never opened, external links, queries, hyperlinks and data connections are never followed, and the worker is handed only the bytes (empty environment).                                                                                                     |
| Hostile text in cells, names, formulas                                 | Cells are one line, `---` lines are indented, names are JSON-quoted; the core neutralizes and fences the text as for any file. Tests run it through the real core and the real backend.                                                                                                                                 |
| A library message, path or stack reaches the model                     | The only failure text is fixed, and no `cause` is kept.                                                                                                                                                                                                                                                                 |

A worker thread is **not a sandbox**: the same notes as the PDF's apply (`packages/worker-pool`
`docs/design.md`).

## Isolation design

`spreadsheet-reader.helper.ts` makes a `WorkerReader` (`@sheavly/worker-pool`) over the process's
**one `WorkerPool`**, which is shared with the PDF reader: the backend makes the pool once, a reader
per format over it, and closes the pool when it stops. So the bound of 2 workers is global for the
whole mix of formats, a workbook and a PDF queue behind each other (accepted: a hostile file costs
at most the pool's workers, whatever the format), and a reader given no pool makes its own and
closes it with the run (a test, or an app with one run). The job names the worker file, the heap
limits, the deadline and the parent-side check; the reader adds the cache, the sharing of identical
reads and the rule of what is kept.

**The worker's files.** `spreadsheet-read-worker.helper.ts` is the worker's entry and everything it
reaches (the zip, the XML, the sheet reading, the prompt renderers and the constants) imports its
siblings with their real `.ts` name, and nothing but types and `node:` modules otherwise, because
Node resolves a worker's imports itself: from source it runs the `.ts` files by stripping types and
resolves no `.js` for a `.ts` file. The build rewrites those specifiers to `.js`
(`rewriteRelativeImportExtensions` in `tsconfig.base.json`, which is how every workspace that reads
this source through the `@sheavly/source` export condition accepts them), so built it is plain
compiled files beside each other. `inspect`, on the main thread, uses the same directory reader and
inflate, so the bounds are the worker's. Both runs are tested: the suites start real workers from
source, and the build was checked by importing the built extension and reading a workbook (see the
change's test plan).

**Time.** The deadline is 8 s, below the core's 10 s, and the pool bounds the queue wait (5 s), so
a read that waits behind two long ones is answered with the retry note before the core's own abort;
a test presents through the real core with two stalled reads and checks it. The literals are kept in
step with the core's by that test.

## Tests

The suites start the real worker: a hand-written writer (`src/testing/zip-writer.fake.ts`: a zip
with a real directory and, on request, a directory that lies; `xlsx-builder.fake.ts`: the OOXML parts)
feeds the directory reader, the inspect, the XML scanner, the text, the pool, the real core
presentation and, in `apps/backend`, the real HTTP app. The adversarial cases: a million-entry
and a zip64 directory, a name that leaves the file, an overlapping part, a part that declares 400 MiB,
a part that inflates to 256 MiB under a claim of 1 KiB, a billion laughs in a sheet, in the shared
strings and in the workbook part, XML nested 200 deep and a tag of 70,000 bytes, a `dimension` of the
whole grid with a cell at its corner, 1,200,000 shared strings under a claim of five million, 1.8
million empty cells and a million empty rows, formulas that would run a command and a hyperlink, hostile
text that is a fake fence, a fake sheet marker, a tag, an escape sequence and a bidi override, cells and
names that look like our lines, and a workbook larger than the core's cap. The lifecycle every format
shares (what the reader keeps, identical reads, the abort and the deadline, the pool's bound, the
retry note against the core's time) runs through suites written once in `@sheavly/worker-pool`'s
`testing/` and passed by the PDF and by this type alike.

The hostile suite asserts on outcomes (the answer's kind, the pool's live-worker count) and on the
event loop's own delay (`maxEventLoopDelayMs`, under 1 s), never on wall-clock time or resident
memory: a loaded machine slows both. The work bounds are asserted by counting (`sheet-work-bounds`:
a counting proxy over the shared strings proves a cell past column 200 or an empty one is never
looked at; the scanner's items and bytes are asserted exactly). An abort mid-read terminated the
worker within the test's bound with none left.

## The work of a read

A read costs what the scanner visits, whatever a handler keeps, so that is what is capped. The
scanner counts every piece of markup it visits (opening and closing tags, comments, instructions,
CDATA) and the bytes it passes, against a budget (`XmlScanBudget`) that it spends: at most
`WORKBOOK_MAX_SCANNED_ITEMS` (5,000,000) and `WORKBOOK_MAX_SCANNED_BYTES` (64 MiB) for the whole
workbook, shared by every part (workbook, relationships, styles, shared strings, sheets), and
`SHEET_MAX_SCANNED_ITEMS` (3,000,000) and `SHEET_MAX_SCANNED_BYTES` (32 MiB) for one sheet, besides
the 1,500,000 cells. The styles are read before the shared strings, which may use the whole budget
and be cut (their cells then show empty, with the note), and the sheets after an exhausted budget
are `not read`. A sheet that reaches a cap ends its text with the scan-limit note; a styles or
workbook part that reaches it is refused (read in part it would be wrong). In a sheet, a cell with
nothing in it, one past `maxColumns` (only the widest such column is kept, for the note) and any
cell of a row beyond its `maxColumns`-th looked at (a row that repeats a cell) cost their tag and
no text work. The count of rows after a row cap is a byte search bounded by the same bytes and by
the rows a grid has; it counts the text `<row` and so also one inside a comment or CDATA, which
only moves a number in a note.

**Measured** (this machine, Node 24, the worker's own code run from source by Node, so no
transpiler's overhead, the machine otherwise idle; ms to read the workbook once, zip inflate
included). The two probes a reviewer built, each about 220 KB to 4 MB zipped:

| Workbook                                                                               | Before the caps  | After              |
| -------------------------------------------------------------------------------------- | ---------------- | ------------------ |
| 9,000,000 `<x/>`/`<y/>` tags with noise (316 KB zipped)                                | 10 to 11 s (\*)  | about 0.7 to 1.1 s |
| one 2,000-character string in 1,450,000 cells, GZ to HC                                | 10 to 11 s (\*)  | about 0.9 to 1.2 s |
| 1,500,000 empty styled cells in 750,000 rows                                           | about 3 s (\*\*) | about 0.9 to 1.2 s |
| worst combined: a shared-strings flood of 6,000,000 tags and 50 sheets of 400,000 tags | not measured     | about 1.0 s        |

(\*) the reviewer's measurement; the same probes measured through `tsx`, whose transpiled closures
cost about twice as much, and while other work ran, were 5 s and 12.8 s. (\*\*) from the earlier
measure of 1.6 microseconds a cell. The scan itself costs about 0.4 microseconds a piece of markup;
the caps put the most any workbook costs at about a second on this machine, so a machine twice as
slow stays near 2 s, a quarter of the worker's 8 s deadline. The same hot path was also made
cheaper (byte comparisons where it built one-character strings, predicates named once instead of
allocated per tag).

## Limits, and what is deliberately not done

- **Process-wide only when the app injects it.** The bound of 2 workers holds for the whole process
  when the app creates one pool and one reader per format and passes them to every run (the backend
  does). An app that creates the extension without a reader gets 2 workers per run.
- **No `.xls`, `.xlsm`, `.ods`**, no password-protected workbooks (an encrypted `.xlsx` is an OLE2
  container, refused as not a zip; an encrypted zip entry is refused), no formula evaluation, no
  charts, images, pivot tables, comments, defined names, conditional formats, data validation or
  styles beyond date detection (a column's colour or width is never read).
- **No row numbers, no merge list.** Empty rows are collapsed and a cell's address is not shown; a
  note says how many rows and columns were left out. A model that needs "cell C7" gets the order of
  the rows only.
- **No hidden rows or columns.** Only a hidden sheet is skipped; filtered-out rows are shown.
- **UTF-8 XML only.** A part with a UTF-16 byte order mark or with NUL bytes is refused (the
  workbook is unreadable); another single-byte encoding is read as UTF-8 and garbles text.
- **A deadline is remembered for a minute, not forever.** The work caps keep a read well under the
  deadline, but a workbook that still takes it (or a machine that is far too loaded) is remembered
  as a timeout for `SPREADSHEET_CACHE_TIMEOUT_MS` (60 s) by the shared reader (`cacheTimeoutMs`,
  `packages/worker-pool`), so it costs one worker for the deadline a minute instead of one on every
  model call, and is tried again after. Only a deadline is remembered, never an abort or a busy
  pool. A verdict the reader is sure of (a refused XML, a damaged part) is cached for good.
- **A worksheet is under `xl/worksheets/`.** A relationship of the worksheet type that points
  anywhere else (`../[Content_Types].xml`, `sharedStrings.xml`), also through percent-encoding
  (`%2e%2e`, `%2F`), is not followed: its sheet is shown as one that could not be read.
- **A thread's heap limit does not cover what the worker allocates outside it.** See the pool's
  design: bounded by the deadline and the pool's workers.
- **`inspect` blocks the event loop briefly.** It reads a directory of at most 1,000 entries and
  inflates at most 32 KiB, whatever the file's size (measured in milliseconds on a 20 MB file).

## Extending

Another OOXML format (`.docx`, `.pptx`) would reuse the zip directory reader and the XML scanner and
bring its own part reader; a rendered or image form is a change to the attachment contract. A format
that needs a library parses in the same `WorkerPool` (`packages/worker-pool`), never in a thread of
its own (`harness/no-direct-worker`).
