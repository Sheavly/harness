# Design

How this workspace works inside, why it is built this way, and how to extend it. Keep the README
to what it is for, its public API and an example; what goes deeper goes here, one topic per file,
each linked from the README.

## What it takes

One attachment type, `text-files.text`, for exactly these media types:

| Media type                    | `inspect` checks                                                      | Facts kept                                                  |
| ----------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------- |
| `text/plain`, `text/markdown` | strict UTF-8, no binary controls                                      | `encoding`, `characters`, `lines`                           |
| `text/csv`                    | UTF-8, quotes balanced, a delimiter (`,` `;` tab `\|`)                | `encoding`, `characters`, `delimiter`, `records`, `columns` |
| `text/tab-separated-values`   | the same, tab only                                                    | the same                                                    |
| `application/json`            | UTF-8, nests at most 128 levels, strict JSON (RFC 8259)               | `encoding`, `characters`, `json`, `entries`                 |
| `application/x-ndjson`        | UTF-8, every non-blank line is JSON (4 MiB a line, 1,000,000 records) | `encoding`, `characters`, `records`, `lines`                |

The facts are at most five short keys (CSV and TSV have five: `encoding`, `characters`,
`delimiter`, `records`, `columns`). `characters` counts UTF-16 code units, what a JavaScript
string of the text reports (an emoji is two), not code points or bytes; a byte order mark is not
counted. `entries` of JSON counts the top level's items or members as written, so a repeated key
counts each time.

No `text/x-…` types: they are a long tail of unregistered names (`text/x-python`, `text/x-log`)
that clients label inconsistently, and a source file can be attached as `text/plain`. A type can
be added when one proves to be common.

## What it refuses, and why

- **HTML, SVG and XML** are text, but they are markup a viewer can run (scripts, external
  entities, embedded handlers). The harness shows the model the text, never a rendering, yet a
  later reader of the stored file (a download, a UI preview) could be harmed, and presenting
  markup needs a decision on sanitizing that this type does not make. They can come later as their
  own type with that decision.
- **UTF-16 and UTF-32** are refused by name (a byte order mark) or by their NUL bytes, with a
  message that says to save as UTF-8. Guessing an encoding turns a refusal into silent mojibake.
- **Binary data**: a NUL, DEL (U+007F) or a C0 control other than tab, line feed, form feed and
  carriage return. The escape character is allowed (terminal logs have it); the core presentation
  replaces it before the model reads it, as it does the C1 controls, bidirectional overrides and
  tag characters. Noncharacters (U+FFFE, U+FFFF) are valid UTF-8 and are kept.
- **Invalid UTF-8**, never repaired: a replacement character would change the file.
- A file the media type claims and the bytes contradict (not JSON, a bad NDJSON line, an unclosed
  quote) is an `invalid_attachment` error, so an upload answers 422. The message names the line
  or the reason and never repeats the file's own text.

## What the model reads

`toText` returns the decoded text and the core does the rest: cap, cleaning, neutralizing, the
fence and the reference line, and paging with `read_attachment`.

- **A capped prefix.** The core keeps at most `MAX_ATTACHMENT_TEXT_CHARS` (2,000,000) characters
  and the core runs `toText` for every file of the history on every model call, so `toText` decodes
  only as far as that and returns at most `TEXT_FORM_MAX_CHARS + 1` characters. The constant must
  stay at least the core's cap (it cannot be imported from an extension); the extra character
  makes the core see a text past its cap and write its cut note. The core only knows the length it
  is given, so for a longer file the note says `of 2000001 characters`: an upper bound, not the
  file's length. `read_attachment` can page only that prefix. A test presents a longer file through
  the real core and reads it to the cap, so a core cap that moves breaks it.
- **Prose** (plain text, Markdown): a byte order mark is dropped and every line ending becomes
  `\n`, piece by piece (a CRLF split between two pieces stays one break).
- **Data** (CSV, TSV, JSON, NDJSON): the text as written, minus a byte order mark. JSON is not
  pretty-printed: re-serializing could change a number (`1e999`, a 30-digit integer) or lose
  duplicate keys, and the original is what the model should quote. A quoted CSV field keeps its
  own line ending.

## Bounds

The core already bounds a file (32 MiB), the text it returns and the time `toText` has. Here:

- **`inspect` reads bytes and makes no string.** UTF-8 validity is `buffer.isUtf8`; controls and
  the character count are one loop over the bytes (every control, quote, delimiter and bracket is
  one ASCII byte in UTF-8, so no decoding is needed to find it); CSV is one pass over the bytes
  with locals only, and its delimiter comes from the first record, read from the first 64 KiB;
  NDJSON finds lines by index and scans each in place, trimming only the whitespace JSON allows
  (a line of U+00A0 or U+FEFF is not blank, and not JSON); line counts are counted on the bytes.
  Memory is the caller's bytes and nothing more.
- **JSON is validated by a strict scanner, not `JSON.parse`.** It is about 250 lines, reads the
  bytes once with an explicit stack, builds no value, and is tested against `JSON.parse` on a
  corpus of valid and invalid documents (leading zeros, lone surrogate escapes, `1e999`, `-0`,
  trailing commas, duplicate keys, Unicode spaces) and on thousands of mutated ones. Because it
  builds nothing there is no breadth bound to keep: `[[],[],…]`, `[{},{},…]`, `[0,0,…]` and a
  3-million-key object of 32 MiB each cost under a second and add no heap, where `JSON.parse`
  took 4 to 8 s and up to 1.2 GB. Depth is bounded at 128 in the same scan, so a depth bomb stops
  at the 129th bracket.
- **`inspect` is synchronous, and cannot yield.** The core's contract is
  `inspect(file): AttachmentFacts`, called without `await` and without a signal, so the work runs
  on the event loop. It is bounded instead: every pass is linear and cheap, and the measured
  cost of a hostile 32 MiB file is 0.4 to 1.2 s of CPU (built code, one machine, the range being
  how loaded it was; the slowest shapes are 33 million newlines as CSV or NDJSON, and 17 million
  JSON scalars). That is a
  block of that long per upload that no timer can interrupt. Making `inspect` async with a signal
  and a deadline is a change to the core's contract, not to this extension.
- **`toText` decodes in 1 MiB pieces and stops at the cap**, checks its signal and yields to the
  event loop between pieces, normalizes each piece, and never joins more than the cap: 32 MiB of
  newlines costs about 0.1 s and 45 MB over the caller's bytes, where the whole file took 4.5 s
  and 1.2 GB. The core still copies the file's bytes before calling it (its own 32 MiB).
- Nothing backtracks. Facts are at most five short keys.
- The tests assert upper bounds of CPU time (`process.cpuUsage`) about three times what was
  measured under Vitest, so a return to the old behaviour fails them and a loaded machine does
  not. Vitest reads every import through a getter, so a hot loop reads its constants into locals
  once; keep it that way when editing one.

## Extending

A new text-like format is a new media type in `text-files.constants.ts`, a check in `inspect` and
a test beside the others; the host refuses a media type another extension already takes.
