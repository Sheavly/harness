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
| `application/json`            | UTF-8, nests at most 128 levels, `JSON.parse` succeeds                | `encoding`, `characters`, `json`, `entries`                 |
| `application/x-ndjson`        | UTF-8, every non-blank line is JSON (4 MiB a line, 1,000,000 records) | `encoding`, `characters`, `records`, `lines`                |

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
- **Binary data**: a NUL or a C0 control other than tab, line feed, form feed and carriage return.
  The escape character is allowed (terminal logs have it); the core presentation replaces it
  before the model reads it, as it does the C1 controls, bidirectional overrides and tag
  characters.
- **Invalid UTF-8**, never repaired: a replacement character would change the file.
- A file the media type claims and the bytes contradict (not JSON, a bad NDJSON line, an unclosed
  quote) is an `invalid_attachment` error, so an upload answers 422. The message names the line
  or the reason and never repeats the file's own text.

## What the model reads

`toText` returns the decoded text and the core does the rest: cap, cleaning, neutralizing, the
fence and the reference line, and paging with `read_attachment`.

- **Prose** (plain text, Markdown): a byte order mark is dropped and every line ending becomes
  `\n`.
- **Data** (CSV, TSV, JSON, NDJSON): the text as written, minus a byte order mark. JSON is not
  pretty-printed: re-serializing could change a number (`1e999`, a 30-digit integer) or lose
  duplicate keys, and the original is what the model should quote. A quoted CSV field keeps its
  own line ending.

## Bounds

The core already bounds a file (32 MiB), the text it returns and the time `toText` has. Here:

- The bytes are decoded in pieces of 1 MiB, each checked as it is decoded. `toText` checks its
  signal and yields to the event loop between pieces; `inspect` is synchronous and linear.
- Nothing here backtracks: JSON depth is a one-pass scan before `JSON.parse`, CSV a single state
  machine, lines are found with `indexOf` and never split into an array.
- Facts are at most four short keys.
- 32 MiB of one letter inspects in a couple of seconds on the test machine; the tests assert a
  loose bound, not a speed.

## Extending

A new text-like format is a new media type in `text-files.constants.ts`, a check in `inspect` and
a test beside the others; the host refuses a media type another extension already takes.
