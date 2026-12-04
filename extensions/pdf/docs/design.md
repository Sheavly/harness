# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## What it takes

One attachment type, `pdf.document`, for `application/pdf`. Its text form is the document's
extracted text; nothing is rendered.

- **`inspect`** (synchronous, no signal: the core's contract) reads bytes and never parses. It
  needs `%PDF-` within the first 1024 bytes, `%%EOF` within the last 8 KiB (trailing garbage up to
  that is tolerated, as readers do) and no `/Encrypt` in a trailer dictionary (below). It keeps
  two facts: `version` (`1.7`) and `linearized`. The page count needs the parser, so it is
  not a fact: the first line of the text form states it (`PDF, page count: 12.`).
- **`toText`** gives that header line, then each page that has text under a marker line
  (`--- page 3 of 12 ---`), in page order. Blank pages are left out and the numbers stay true. A
  page's own line that looks like a marker (`--- page 3 of 12 ---`, with any spacing or case) is
  indented by two spaces, so text in the PDF cannot pass for one of ours. A
  document with no text on any page gives one fixed line, `This PDF has no extractable text (it may
be scanned images); no OCR is available.`, and nothing else. The wording is in `pdf.prompt.ts`.
- **Text order and tidying.** Text is in the order the document's content stream draws it, which is
  what select-all gives; for most generated PDFs that is reading order, for a few (multi-column
  layouts, tables) it is not, and nothing here reorders it. Each page's text is tidied
  deterministically: line endings become `\n`, runs of spaces and tabs one space, lines are
  trimmed, three or more line breaks become two. Nothing else: no hyphenated break is joined and no
  line reflowed, because a guess that is sometimes wrong changes what the document says.
- **Caps.** The first 200 pages (`PDF_MAX_PAGES`; the header says when the document has more) and
  at most `PDF_TEXT_MAX_CHARS + 1` characters, one past the core's `MAX_ATTACHMENT_TEXT_CHARS`
  (2,000,000), so the core sees a longer text and writes its cut note. The constant must stay at
  least the core's cap (an extension cannot import it).
- **Failure.** A PDF that passes `inspect` and that the parser says is bad (a damaged
  cross-reference table, a truncated stream: `unreadable`, or a password: `encrypted`) throws an
  `AttachmentError` with a fixed message (`Could not read this PDF.`). The core catches it and shows
  the model the file's placeholder line with its reference and no text; nothing the library said (a
  message, a path, a stack) is kept as the `cause` or shown. A failure that says nothing about the
  file (all workers busy for longer than the queue bound, the deadline, the memory limit, a worker
  that crashed or sent what could not be read) is not an error: the text is the fixed line
  `This PDF could not be read right now; it will be tried again on the next turn.`
  (`pdf.prompt.ts`), because the core shows an error as a bare name and the model should know the
  file is there and may be read next turn. It is never cached, so the next call really tries again.
- **`/Encrypt`, a hint.** `inspect` looks for `/Encrypt` only inside a trailer dictionary: the
  text after the last `trailer` before the last `startxref` (found in the last 16 KiB; the
  dictionary searched in the 8 KiB before it), or, when a cross-reference stream comes after that
  (`/XRef`), that object's dictionary from `obj` to `stream`, plus the first-page trailer of a
  linearized file (whose last trailer leaves `/Encrypt` out). The same text in a content stream, a
  string or an annotation is no reason to refuse a normal PDF (tested). It is a cheap hint, not the
  authority: a layout it misses reaches the worker, whose `PasswordException` is reported as
  `encrypted`, kept by the cache and answered with the same fixed message, so a false negative
  costs one parse.

## Library decision

The requirement: a complex file type lives in an extension, not the core, and the library's
license must be permissive (MIT, Apache-2.0, BSD, ISC); GPL, AGPL, LGPL, SSPL, commercial and
unknown are refused.

| Candidate    | Version (checked) | License    | Verdict                                                                                                                                                                                                                     |
| ------------ | ----------------- | ---------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unpdf`      | 2.2.3             | MIT        | **Chosen.** No dependency, no native code, no install script, 3.1 MB; bundles PDF.js 6.5.438 as a serverless build; published from `unjs/unpdf`, steady releases (2.0 to 2.2.3 in a month).                                 |
| `pdfjs-dist` | 6.5.438           | Apache-2.0 | Acceptable license and the source of the parser, but 37.6 MB unpacked, an optional native dependency (`@napi-rs/canvas`) and a build aimed at browsers (the Node build is the "legacy" one). `unpdf` ships the same parser. |
| `pdf-parse`  | 2.4.5             | Apache-2.0 | Rejected: a hard dependency on `@napi-rs/canvas` (native prebuilt binaries) and on `pdfjs-dist` pinned to 5.4.296, a version behind the one `unpdf` bundles; 21 MB.                                                         |
| `pdf2json`   | 4.1.1             | Apache-2.0 | Not chosen: its output is positioned JSON of its own model, needing more code to get reading text, and it needs Node 22.23 or newer; no advantage over PDF.js, which has the larger maintenance behind it.                  |
| `@pdfme/*`   | 6.2.8             | MIT        | Not chosen: made to generate PDFs from templates; the converter pulls `unified`, `remark-*` and `clawpdf` and extracts no text.                                                                                             |

`unpdf` 2.2.3 is pinned exactly in `package.json` (`"unpdf": "2.2.3"`, no caret): the parser reads
hostile bytes, so an upgrade is a decision with its own review, not a `npm install` side effect.
It is the only third-party runtime dependency, and it is in this extension's `package.json` only.

**Licenses of everything that ships** (`npm ls --all --omit=dev -w extensions/pdf` shows no
dependency of `unpdf`: its `pdfjs-dist` and `@napi-rs/canvas` are optional peers, not installed,
and unused here):

| Component                                                   | License                  | Where                                               |
| ----------------------------------------------------------- | ------------------------ | --------------------------------------------------- |
| `unpdf` 2.2.3                                               | MIT                      | `node_modules/unpdf/LICENSE`                        |
| PDF.js 6.5.438 (Mozilla), bundled in `unpdf`                | Apache-2.0               | `node_modules/unpdf/dist/licenses/LICENSE_PDFJS`    |
| PDFium JBIG2 decoder (Google), bundled WASM and JS fallback | BSD-3-Clause             | `…/LICENSE_JBIG2`                                   |
| OpenJPEG (JPEG 2000), bundled WASM and JS fallback          | BSD-2-Clause             | `…/LICENSE_OPENJPEG`                                |
| Mozilla's builds of those two decoders                      | Apache-2.0, BSD-2-Clause | `…/LICENSE_PDFJS_JBIG2`, `…/LICENSE_PDFJS_OPENJPEG` |

No GPL, AGPL, LGPL, SSPL, commercial or unknown license is in the closure. The image decoders are
bundled in `unpdf` but never reached here: images are not decoded (`useWasm: false`, no rendering).

**Security checks.** `npm audit` reports 0 vulnerabilities for the installed tree, and the GitHub
advisory page of `unjs/unpdf` lists none. PDF.js had CVE-2024-4367 (arbitrary JavaScript through a
font program evaluated with `isEvalSupported`), fixed in 4.2.67; 6.5.438 is well past it, and this
version has no `isEvalSupported` option at all and no `eval` or `new Function` in the bundle. A
test (`pdf-hostile.helper.test.ts`) reads the installed bundle and fails if either returns, so an
upgrade cannot silently bring dynamic evaluation back. `unpdf` has no install script and no native
code. It needs Node 24 (this repo's) and is ESM only. Releases are the maintainer's own; the PDF.js
inside is Mozilla's, rebuilt by `unpdf` for each of its releases.

## Threat model

A PDF is a hostile, complex format parsed by a large JavaScript library, from a file a user (or a
tool, or a model through `attach_file`) supplied, and the core presents it on **every** model
call. The risks, and what answers each:

| Risk                                                        | Answer                                                                                                                                                                                                                                                                                         |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The parser loops or runs very long (a decompression bomb)   | A worker thread with a deadline (8 s, or what is left of a 9 s budget after the queue wait, both below the core's 10 s): the worker is terminated, the server's event loop was never involved.                                                                                                 |
| It fills memory                                             | `resourceLimits` on the worker (256 MiB old generation, 32 MiB young, 4 MiB stack): the worker dies with `ERR_WORKER_OUT_OF_MEMORY`, the server lives.                                                                                                                                         |
| A bug in the parser crashes the process                     | The crash is in the worker's thread: an `error` or `exit` event, handled as an unreadable file.                                                                                                                                                                                                |
| Many PDFs at once (uploads, several conversations)          | At most 2 workers in the whole process (`WORKER_POOL_DEFAULTS`, one pool shared with every other format), a first-come queue of 16 that waits at most 5 s, then the retry note.                                                                                                                |
| The same PDF parsed on every call, or at once               | A cache of the text by SHA-256 of the bytes, bounded; only what holds for the file is kept (text, `encrypted`, `unreadable`), never a timeout or a crash. Concurrent requests for the same bytes share one parse.                                                                              |
| It runs code (JavaScript, `Launch`, `OpenAction`)           | PDF.js runs no document script in this build (no scripting option exists); a test with a never-ending script action parses normally.                                                                                                                                                           |
| It reaches the network or the disk                          | No font, CMap, wasm or ICC URL is given, `useWorkerFetch`, `disableAutoFetch`, `disableStream`, `disableRange` are off or on as needed, and the worker is handed only the bytes; a test with URI actions, a URL file specification and a remote font shows a local server receives no request. |
| It reads the server's secrets                               | The worker has an empty environment (`env: {}`) and its output is dropped (`stdout`, `stderr` are read and discarded).                                                                                                                                                                         |
| It lies to the parent                                       | What a worker posts is checked (`parseWorkerOutput`): a shape that is not an answer, a page count that is not a positive integer or is below the pages sent, more pages than asked, or text past the caps (per page and in all) is a `failed` worker, not kept.                                |
| Hostile text in the document (tags, fake fences, bidi, ESC) | The core neutralizes and fences the text on presentation, as for any file; tests run it through the real core and the real backend.                                                                                                                                                            |
| A library message, path or stack reaches the model          | The only failure text is fixed (`Could not read this PDF.`), and no `cause` is kept.                                                                                                                                                                                                           |

### What a worker thread is not

A `worker_thread` is **not a sandbox**. It has the same filesystem, network and `/proc` access as the
host process, and shares its address space limits and its user. `env: {}` only empties the
worker's own `process.env`; it hides nothing on disk (a worker could read `~/.sheavly` or
`/proc/<pid>/environ` itself). That the parse stays offline relies on the PDF.js options listed
below (no fetch, no font or CMap files, no scripting) plus a test with a local server, not on any
isolation. A remote-code-execution bug in the parser would run with the **full rights of the
process**. What actually mitigates that here: no `eval` or `new Function` in the library (a test
reads the installed bundle), a pinned and vetted version, the resource limits, the deadline, and
the bounded pool. For production the stronger step, **not built here**, is to run the parse in a
separate low-privilege process (its own user, no network, no access to the home folder) or under
Node's permission model (`node --permission` with only the read access it needs), with the bytes
passed over a pipe.

Smaller points that follow from the design: the text of a PDF is untrusted data, and a page marker
line in it is indented so it cannot be mistaken for ours (the fence and neutralizing of the core
apply on top); and the cache is per process, so how long a call takes shows whether the same bytes
were parsed recently (a timing side channel between conversations of one server, accepted since
they are one user's).

## Isolation design

The machinery is the generic one of `@sheavly/worker-pool` (its `docs/design.md` is the full
description; this section says what it means for PDFs): the `WorkerPool` runs each parse in a **fresh
`worker_thread`**: one worker, one document, terminated when it answers, when the deadline passes or
when the caller's signal aborts. Nothing of one document survives into the next (no parser state, no
font cache), and a worker needs no recycling policy. The cost is a start per parse (about 100 to 250
ms, mostly loading the 1.7 MB parser), which the cache pays once per PDF in a run. What is the
PDF's own is the job (`pdf-job.utils.ts`: the worker file, the caps, the heap limits, the check of
what the worker posts), the reader (`pdf-reader.helper.ts`) and the rule of what is kept
(`pdf-conclude.utils.ts`).

- **Slots.** `maxWorkers` (2) parses run at once, in the whole process and for every format; the
  rest wait in a FIFO queue of `maxQueued` (16) for at most the pool's `queueWaitMs` (5,000, from
  `WORKER_POOL_DEFAULTS`), and a full queue or a wait that passes the bound is a
  `WorkerPoolBusyError` (read as the retry note, not cached). A waiting parse
  leaves the queue when its signal aborts. The slot is released after the worker is gone, so the
  number of live workers never exceeds the bound, even for one that is ending. A slot granted to a
  parse whose signal has aborted, or after `close`, starts no worker (checked right before the
  worker is made, with no `await` in between). A worker's `error`, `messageerror` or `exit`
  without an answer is `failed` (terminated, not cached); an `exit` after an answer changes
  nothing.
- **One pool per process, for every format.** The cache and the sharing of identical parses live
  in the PDF's reader, a `WorkerReader` over a `WorkerPool`. A server makes **one pool** at process
  level, shared with the reader of every other format parsed in worker threads (the spreadsheet's),
  and **one PDF reader** over it, which it passes to every conversation's `createPdfExtension({
reader })` (the backend: `createBackend` makes the pool and both readers, passes them through
  `servedConversation` to `createBackendHarness`, and `closeServer` closes the pool after the
  conversations, so a stopping server terminates running workers). A PDF and a workbook therefore
  queue behind each other: a hostile file costs at most the pool's workers, whatever the mix of
  formats. `createPdfReader()` with no pool makes its own, and with no `reader` option the extension
  makes its own and closes it in `deactivate`: that is for tests and apps with one run, and gives
  that run its own 2 workers. A run that ends never closes a reader it was given.
  **Worst case memory:** 2 workers × (256 MiB old + 32 MiB young generation) of heap, plus the
  ArrayBuffers (inflated streams, images) the heap limit does not count and only the deadline
  bounds (a 300 MiB stream was measured at about 4 s): in the order of several hundred MiB to
  about 1 GiB for the whole process, however many conversations parse a bomb at once. The queue
  of 16 holds only the bytes the callers already hold.
- **In-flight de-duplication.** Callers that ask for the same bytes (same SHA-256) while a parse
  runs share that one parse: a map by hash holds it with a count of the callers that wait. Each
  caller keeps its own signal: an abort rejects only that caller, and only when the **last**
  waiter aborts is the parse's own signal aborted, which terminates the worker (the parse is
  dropped from the map at once, so a later caller starts a new one).
- **Deadline.** `PDF_DEADLINE_MS` (8,000) is below the core's `TEXT_FORM_TIMEOUT_MS` (10,000), but
  the worker's clock starts after the slot is acquired, so a request queued behind two long parses
  would have been cut off by the core's timer on every model call. So: the wait for a worker is
  bounded (the pool's `queueWaitMs`, 5,000), and the worker's deadline is the less of 8,000 and what is
  left of `PDF_CALL_BUDGET_MS` (9,000, the core's time less a margin for hashing and rendering)
  after the wait: at the worst 5 s wait + 4 s parse, always an answer before the core's abort. The
  extension cannot import the core's constant, so these are literals kept in step by a test that
  presents through the real `presentMessages` with a pool stalled by two parses that never answer
  and expects the retry note, not the core's own "took too long" placeholder.
- **Abort.** The signal `toText` receives (the core's timeout, the call's deadline, the run's
  abort) terminates the worker and rejects with its reason; an abort is never cached.
- **Limits.** `resourceLimits` bound the JavaScript heap. They do **not** bound `ArrayBuffer`
  memory, which is where a decompression bomb lives (a stream inflates into a typed array): the
  deadline is what ends that case, and a 300 MiB stream was measured inflating in about 4 s, so
  the memory of a worker can reach hundreds of MiB for the seconds it lives. Two workers at once, per
  run, bound it, and the deadline caps the time. A hard byte cap would need the library's own
  limits, which it does not offer for stream sizes; the design says so rather than claim one.
- **The worker file.** `pdf-extract-worker.helper.ts` is the worker's entry and imports no file of
  this package, only types (erased) and `unpdf`, because Node resolves a worker's imports itself.
  Run from source (Vitest, `tsx`) it is the `.ts` file, which Node 24 runs by stripping its types;
  built, it is `dist/pdf/pdf-extract-worker.helper.js`, a plain compiled file beside the reader. The
  reader picks the suffix from its own `import.meta.url` (`workerFileUrl`). It is not an entry
  anything imports: on the
  main thread it does nothing. Both runs are tested: the suites start real workers from source, and
  the build was checked by importing the built extension and extracting text from a PDF (see the
  PR's test plan).
- **What the worker is given.** The bytes (copied, never transferred, so the caller's view is
  intact) and the caps. It opens the document with every option that could reach beyond them off.
- **Cache.** The worker-pool package's `OutcomeCache` keeps the outcome by the SHA-256 of the bytes
  (never the name; the hash is computed off the event loop with `crypto.subtle`), least recently
  used first, at most 16 results and 8,000,000 characters in all; a text larger than that budget is
  not kept. A failure that is the parser's verdict (`unreadable`, `encrypted`) is kept too, so a
  hostile file costs one parse and not one per model call. A deadline, the memory limit, a crashed
  or unreadable worker, a full queue and an abort say nothing about the file and are **not** kept
  (`PDF_FAILURE_CACHEABLE`): the next call tries again, so a machine that was busy once does not
  make a good PDF unreadable for ever. The cache is per process, with the pool. One exception to
  that, and not in this cache: the reader opts in (`PDF_CACHE_TIMEOUT_MS`, 60,000) to the pool
  package's short memory of a real deadline, so a PDF that is too costly to parse is answered with
  the retry line for a minute without a worker, then tried again. An abort, a cut call budget, a
  crash and the memory limit are never remembered.

## Limits, and what is deliberately not done

- **Process-wide only when the app injects it.** The bound of 2 workers holds for the whole
  process when the app creates one reader and passes it to every run (the backend does). An app
  that creates the extension without one gets 2 workers per run.
- **No OCR.** A scanned PDF says it has no text. No page is rendered or turned into an image (a
  later layer could render a page for a vision model).
- **Password-protected PDFs are refused**, with a fixed message, at upload. `/Encrypt` in a
  trailer also marks a file with only an owner password, which some readers open freely: refusing
  it is the price of not parsing in `inspect`. A file whose `/Encrypt` the hint does not find
  fails in `toText` as `encrypted` (the parser's password error), once, and is kept.
- **No forms, annotations, outlines, attachments or metadata.** Only the page text.
- **No reading-order analysis.** Content-stream order, as above.
- **No language heuristics.** CJK text that depends on character maps the document does not embed
  may extract as nothing or as wrong characters: no CMap is loaded (no file and no URL).
- **Fonts.** None is loaded from the system or fetched; text is extracted from what the document
  embeds, which is enough for text and not for drawing.
- **`inspect` blocks the event loop briefly.** It searches a few windows of the bytes (about 41 KiB
  in all, whatever the file's size), a fraction of a millisecond, measured on a 30 MB file; the
  contract has no signal to give it.

## Tests

The suites start the real worker: a hand-written PDF writer (`src/testing/pdf-builder.fake.ts`:
a valid file with exact cross-reference offsets, text pages, a character map for hostile
characters, and slots for hostile objects) feeds the pool, the type, the real core presentation and,
in `apps/backend`, the real HTTP app. The tests of the pool itself (a worker that never answers,
spins, fills memory, posts garbage or exits, the races of a slot granted in the tick of an abort or a
close) moved with the pool to `@sheavly/worker-pool`; what a format shares (what the reader keeps,
identical reads, one reader for every run, the retry note against the core's time, an abort and a
deadline on a costly document, the refusals of an upload) is a suite written once there and passed
by this type and by the spreadsheet type alike (`describeReaderKeeps`, `describeSharedRuns`,
`describeCostlyReads` and the others, wired by `src/testing/pdf-format.fake.ts`). Waits are measured by the event loop's own
delay (`maxEventLoopDelayMs`, in `@sheavly/worker-pool`'s `testing/`) with generous bounds, never by a tight wall-clock limit. The two 256
MiB tests hold a worker and the test's own buffer of that size for a few seconds. The
adversarial cases: a 10,000-page document (200 read, in under a second), a page tree that claims two
billion pages, a stream whose length is a lie, a cross-reference table and a page tree that loop, objects nested
200,000 deep, a stream that inflates to 256 MiB (stopped by the deadline, the event loop free, no worker left,
and an abort mid-parse terminating the worker), active content, and no request reaching a local server.

## Extending

Rendering a page as an image would be a second text-free form for vision models, a change to the
attachment contract rather than to this type. A hard memory cap would be a Node permission or
`--max-old-space-size` boundary around a process, not a thread.
