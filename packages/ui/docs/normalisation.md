# Normalisation

`normaliseView(authored)` turns what an author wrote into what the wire carries, so no UI parses
anything (spec §4.6, §10.5). It is the host's pipeline, and the author's tests call the same one
(`validateView`, `renderText` and `simulate` normalise first, so a test sees the wire).

```ts
type NormaliseResult = { ok: true; view: ViewComponent } | { ok: false; issues: ViewIssue[] };
```

The input is untrusted, so a refusal is a **value** (`{ ok: false, issues }`; the views channel's
fold answers `{ ok: false, refusal }` the same way), not a throw: the function never throws on
**JSON data**, however hostile (deep, huge, `__proto__` keys). The property test runs seeded random
trees full of escapes, bidi controls, lone surrogates, huge lines, many runs, payloads around the
depth bound and `constructor` keys, and `normalise-hostile.test.ts` puts values 2,000, 20,000 and
100,000 levels deep in several places; CI runs them on its Node (24), and they were run on 24 and 26. An issue is the protocol's `{ path, code }` (`root.children.2.title`, `too_big`), at most 20,
and never holds a value. Every JSON value a view carries (an action `payload`, `values`, `data`)
is bounded to 32 levels by the protocol before any recursive parse; a `RangeError` from the wire
check is also turned into a refusal (`root`, `too_deep`) as a backstop.

**Code of the author's that throws while the input is first read is refused, not thrown**: an
object with a throwing getter, a Proxy whose trap throws, or a `toJSON` that throws makes the
first step (serializing the input to measure it) fail, and the answer is `{ ok: false, issues:
[{ path: 'root', code: 'invalid_type' }] }`, so an extension's broken data cannot throw out of
the host. The author's error is not kept: an issue holds no value.

**The author's object is read once.** That first serialization is the only read: its text is
size-checked and parsed back into the one plain copy, and every later step (the walk, the rules,
the wire check) reads the copy. A getter, Proxy or `toJSON` that answers differently on each read
(small for six reads and 100,000 levels deep on the seventh, say) cannot show one thing to a check
and another to the write: it is invoked once and its first answer is what counts. The copy is
JSON, as the wire is: a field that is `undefined` is gone and a `toJSON` is applied.

`copyAuthoredInput(authored)` is that first step on its own: `{ ok: true, copy }` (size,
serializability and `__proto__` keys checked, never throws) or `{ ok: false, issues }`. A caller
that must look inside the value before `normaliseView` runs, as the host does for the manifest's
declared uses (`@sheavly/extension`'s `context.ui`), takes the copy first and walks the copy
only.

## The pipeline

1. **Validate the authored input, before anything recurses.** Its serialized size
   (`MAX_AUTHORED_BYTES`, 1 MiB: larger than the wire's 48 KiB because normalising shrinks some
   of it; a value too deep to serialize is too big too), a refusal of `__proto__` as an own key,
   then the protocol's bounds walk (`walkTree`, iterative: depth, component count, unique ids,
   known component types, with `markdown` allowed as an authoring type where any component may
   stand). The recursion that follows is therefore bounded by the walk.
2. **Run the rules**, in order, on every component, parents before their children. A rule
   replaces a component where it stands, or refuses it with issues at a path inside it.
3. **Re-check the result against the wire**: the protocol's `validateView` (size, depth, count,
   ids, the schemas), because a rule can make a tree bigger. An issue found here is reported at the
   **authored component** that produced the part it is in: a rule replaces a component in place,
   so a rewritten component has the same path before and after, and an issue inside one is
   reported at the component, never at a path inside what the rule made. Every other issue keeps
   its path. The output on success is a fresh tree parsed by the wire schema: it shares nothing
   with the input and always parses.

Paths are the protocol's: `children.<index>`, `items.<index>`, a table row by its id. (The spec
says paths use component ids where present; the protocol's walk uses indexes for children and
ids for rows, and the normaliser follows the protocol so one path means one thing.)

## The rules

`normalisationRules()` is the ordered list; the pipeline does not change when a rule is added.
`normaliseWithRules({ authored, rules })` is the same pipeline with the rules given (a test of a
rule uses it). A rule is `{ name, applies(node), rewrite(node, { path }) }` with `rewrite`
returning the new node or `{ ok: false, issues }` (a `path` inside the node, `''` for the node
itself); `path` is where the node stands in the authored view (`root.children.1`), unique, so a rule
can derive ids from it. A rule that expands a component (`markdown`, #697 `diff`) stands where the
component stood; the nodes it makes are then visited by the rules after it and by the recursion. The pipeline descends through
`stack` and `section` children and `list` items (`CONTAINER_CHILD_KEYS`): the only places an
authoring-only component can sit today. A new authoring shape also joins `AuthoredComponent`
(`authoring/`) and the bounds pre-check's known types, which is the one place besides the rule
list that changes.

### `markdown` (the first rule, spec §4.6)

`ui.markdown(source)` (or `ui.markdown({ id, alt, source })`) is the one authoring-only component
of prose: no UI parses markdown, the host turns it into core components once, when the view is
written. It is parsed with `mdast-util-from-markdown` and the `micromark` GFM table and
strikethrough extensions: a CommonMark parser that builds a tree and renders no HTML. They were
chosen over a regex-based lexer (`marked`) and over `markdown-it` (whose closure holds a Python-2.0
licensed `argparse`, which `scripts/licenses.mjs` does not allow) for being the spec's choice, a
state machine built to the CommonMark test suite, pure ESM and MIT throughout.

| Markdown                       | Wire                                                                                                                                                                                    |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| root                           | a `stack` with the markdown's `id` and `alt`                                                                                                                                            |
| paragraph                      | `text` with runs: `strong`, `em`, `code`, `href`; more than 64 runs make several `text`                                                                                                 |
| `~~strikethrough~~`            | its text with the `~~` markers kept: the wire has no strike style                                                                                                                       |
| heading                        | `section` (title as runs, level 1 to 3; deeper clamp to 3) holding what follows it up to the next heading; the next heading's section is its **sibling**, never inside it (see "Depth") |
| list, nested list              | `list` (`ordered` when numbered; the start number is not kept); an item with several blocks is a `stack`; what nests too deep is indented lines of text (see "Depth")                   |
| fenced or indented code        | `code`; the first word of the info string is the `language` when the wire accepts it (lower-cased)                                                                                      |
| table                          | `table`: columns `c0…` labelled by the header, `text` format, alignment kept, row ids from the markdown's path                                                                          |
| block quote                    | `stack` whose `text` children are `muted`                                                                                                                                               |
| thematic break                 | `divider`                                                                                                                                                                               |
| soft and hard breaks           | a `\n` in the run text                                                                                                                                                                  |
| link, autolink, reference link | a run with `href`, only for `http`, `https` and `mailto` URLs of the wire's link shape                                                                                                  |
| link text naming another host  | the link, then ` (evil.com)` as plain text: `[bank.com](https://evil.com)` says where it goes (see below)                                                                               |
| any other link target          | its text alone, as literal text: `javascript:`, `data:`, `file:`, a relative path, a URL with a space                                                                                   |
| image                          | a link run to its URL labelled with its alt (no remote images); an unsafe URL leaves the alt                                                                                            |
| raw HTML, inline or block      | literal `text`: shown as written, never interpreted                                                                                                                                     |

**The source is untrusted** (a model's or an extension's text), so before parsing it is cleaned
like any other text: line breaks become `\n`, and every control, bidi, zero-width and other format
character the SGR rule removes (`sgrToRuns`, spec §6.1) is dropped, a lone surrogate becomes
U+FFFD. The URL check is the wire's own (`isLinkUrl`, `PLAIN_URL_PATTERN`, 2,048 characters).

**Bounds.** The authoring cap is 20,000 characters (`MAX_MARKDOWN_CHARS`; over it, `too_big` at
`<path>.source`). The parser is not linear on every input (it is quadratic in lazy continuation
lines, in container markers, in emphasis delimiters, in setext lines: 10,000 lines of any of them
take one to five seconds), so a source is read once, linearly, before it is parsed
(`normalise-markdown-budget.utils.ts`), and every bound is a **count**, so the parser's worst case
is fixed by the caps and not by the shape of the input:

| Cap (constant)                                   | Value | What it refuses (`too_big`, `too_deep` for the first)                                                                                                |
| ------------------------------------------------ | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| container markers on one line (`MAX_…NESTING`)   | 16    | `> - > - …`: a line nested deeper than any view (`too_deep`)                                                                                         |
| lines (`MAX_MARKDOWN_LINES`)                     | 2,000 | a source of 20,000 characters with lines of ten or fewer: a column of words. Bounds every unknown line-quadratic case                                |
| container markers in all (`…_MARKERS`)           | 3,000 | more bullets, quotes and numbers than a view's 500 components could hold                                                                             |
| lazy lines (`…_LAZY_LINES`)                      | 1,000 | lines after a quote or list line, with no blank line and no marker of their own: a hand-wrapped list of 1,000 wrapped lines with no blank line in it |
| emphasis delimiters `*` `_` `~` (`…_DELIMITERS`) | 3,000 | more emphasis marks than any prose has in 20,000 characters (a code block full of `_` counts)                                                        |
| rule lines of only `=` or `-` (`…_RULE_LINES`)   | 500   | 500 setext underlines or thematic breaks                                                                                                             |

What passes takes at most about 12 times a plain 20,000-character document (about 10 ms), that
is 120 to 160 ms on a developer machine: the worst measured are `[a](` repeated to the cap and
3,000 markers. The quadratic cases the caps prevent take 250 to 500 times a plain document (two
to five seconds). `normalise-markdown-adversarial.test.ts` and `-hostile.test.ts` therefore hold
every source to **60 times a plain document normalised in the same run** (a moment before and
after it, the slower of the two; at least 250 ms, at most 20 s as a backstop), not to a number of
milliseconds: a slow or loaded CI machine slows both sides and the ratio holds (checked with 30
busy threads on 20 cores), while a quadratic parse stays far over it (the test also times one, to
show the check can fail). They cover 150 seeded random mixes of the slow constructs, each
construct repeated to the authoring cap and the worst at each cap. The ordinary documents of
this repository (every README, guide and spec, cut to 20,000 characters) pass the caps, which
`normalise-markdown-budget.utils.test.ts` checks, with each cap and one more. The converter
descends at most 16 levels of inline styles (`too_deep`), and a table of more than 16 columns,
500 rows or a cell of more than 64 runs is `too_big`. All of these, and an expansion no fit
makes small enough for the wire (500 components, 100 children of a stack, 200 items of a list,
48 KiB: see "Fits"), are refused **at the markdown component's own path** (`root.children.1`),
never inside what it would have made. Nesting is not among them (see "Depth"). A code block with a line that starts with 17 `>`
is refused too: that is the price of the bound.

**Depth.** A reply is never refused for how deep its lists and quotes nest. The wire is 8 levels
deep and the markdown's own `stack` stands wherever the author put it, so the rule reads the
levels left below it from its path (`room`: `8 − depth of the stack`; `ui.stack(ui.markdown(…))`
leaves 6, a markdown in a section in a stack 5, one in a list item in a section 4) and fits the
document to them:

- A heading costs **one level** whatever the document: its `section` is a sibling of the
  previous heading's, and holds the blocks up to the next heading. (The spec's first wording
  nested sections by level; three headings then ate three levels and left no room for a list.)
  With no room for a section (one level left) a heading is a bold `text`.
- A `list` or a quote costs a level and needs one more below it; a list item that holds more than
  a paragraph (a paragraph and a nested list) is a `stack`, a second level. So each nested list
  costs two, and a reply keeps **three** lists nested in a stack with no heading and **two** with
  headings; in a section in a stack it keeps two with or without headings; one level lower
  (a markdown in a list item in a section) two without headings and one with.
- What does not fit is not dropped: it is the lines of the item's `text`, the nested list
  indented under its item with its marker (`- `, `1. `), a quote led by `> `, a code block as its
  lines, a table as `a | b` rows. Nothing is lost, and the reader sees the structure.
- Only a markdown on the deepest level, with no room for even its children, is refused
  (`too_deep`, at the markdown): it is the author's placement. A presenter that frames a reply
  keeps its chrome to three levels above the markdown (a card, a section, a stack), which leaves
  the 5 levels above for a heading, a list nested twice and its text as components.

**Fits.** A long or dense reply is not refused for what it would be as structure when it fits as
something simpler. The source is parsed once and converted as the first of four fits
(`MARKDOWN_FITS`) whose result the wire takes as a stack of its own (`validateView`: its size,
its component count, what a list or stack holds), so a document that is more than a list holds,
or too many components or bytes, is tried again from the same tree, cheaply:

1. `structured`: lists and quotes nest while there is room (the rules above).
2. `flat`: every list and quote is the indented lines of a text; headings (as sections), code and
   tables are kept.
3. `merged`: and neighbouring texts of one tone are one text, paragraphs a blank line apart (so
   200 paragraphs are a few texts, not 200 components).
4. `plain`: and the text has no styles, and a link is its text followed by its URL in brackets
   (`docs (https://example.com/d/3)`): the same words in the fewest bytes runs can take. Only
   here is a link no longer a link run; from `flat` up, the link in a table row or in the lines
   of a list stays one. A link in the tail of an item past the run cap is its text and its URL.

What a source that no fit takes is `too_big` at the markdown: more than 100 code blocks or
dividers (never merged), tables of more than 500 rows, a markdown that alone is over 48 KiB as
plain words. The largest ordinary reply accepted is the authoring cap itself: bullets with bold,
a link and code up to 344 of them (19,965 characters), 367 groups of four nested bullets, a quote
of 472 rich bullets, and 22 copies of the sample reply (19,688 characters). The retry costs the
conversion again (a few milliseconds each), not a parse, and the time test holds it, and the
source refused as every fit, to the same bound as every other source.

**Where a link goes.** A link whose text names a host that is not the link's own
(`[https://bank.com](https://evil.com)`, `[bank.com](https://evil.com/x)`; `www.` and case are
ignored, only the first 256 characters of the text are read) is followed by ` (evil.com)`, plain
text and not a link, in the same style. `viewText` prints every link's URL after its text already
and a UI always shows a link's destination (the contract of a link target), so this is for a UI that shows it only on hover: the
host is in the text itself. The spec's row says link runs and does not forbid the note; a text that
names no host, or the link's own, gets nothing.

**The memo.** The converted components are memoised by the content of the source and the place it
stands (the key is the text itself: this package runs in a browser too, where `node:crypto` does
not exist, and a `Map` hashes its keys; the place is in it because a table's row ids and the
room below come from the path, so the same text in two places is two entries and can never
collide), in an LRU of 64 shared by the process (`sharedMarkdownMemo`; a host that wants one per
extension passes `markdownRule({ memo: createMarkdownMemo() })` to `normaliseWithRules`). A
repeated `put` costs a lookup and a copy, not a parse. The memo holds components, never the
parser's tree (a 20,000-character source makes a tree of about 5 MiB, so 64 of them were 320 MB):
an entry is at most 48 KiB of JSON (`MARKDOWN_MEMO_ENTRY_BYTES`, one view, which the rule enforces
on every expansion and the memo again before it keeps one) and a key of at most 20,064 characters
(`MARKDOWN_MEMO_KEY_CHARS`, counted at two bytes each), so the memo is at most 64 × (48 KiB +
40 KB) = about 5.5 MiB whatever it is given (`stats().bytes` is the total). A hit is a copy, so
nothing a caller changes reaches the memo.

**No Node API.** The package's source imports no `node:` module, no UI framework and no client
(its tests and fakes may): the reference presenters normalise a message in the web UI, so a
browser bundles it. `@sheavly/ui` spreads `frameworkAgnosticConfinement` in its lint config, the
rule `@sheavly/ui-runtime` is held to, and a test in `@sheavly/eslint-config` fails if the
package stops being held to it. The parser's closure is browser-safe too (the one `node:` import
in `micromark` is its `stream` entry, which nothing here imports), and the protocol's view modules
use none (its handshake uses the Web Crypto global).

**Deterministic**: the same source gives the same tree, with or without the memo. Row ids are
`md-<indexes of the path>-t<n>-r<n>`.

### `log-lines` (spec §6.1)

A `log` with `lines` and no `source` is rewritten:

- each raw line `{ text, tone?, at? }` goes through the protocol's `sgrToRuns`, with `maxRuns` the
  field's cap (32), in the log's `ansi` mode (`strip` when absent): `sgr` keeps the colours as
  tones, `strip` removes them. OSC, DCS, every other CSI and escape, C0 and C1 controls, bidi and
  other format characters never reach the wire; `\r` keeps what follows the last one; a line over
  4,000 characters is cut; runs past the cap are folded into the last, so the text is never lost.
- **One wire line per `\n`** (a text ending in `\n` has no empty line after it); each keeps the raw
  line's `tone` and `at`. The SGR style does not carry from one line to the next.
- `ansi` is consumed: on the wire it is for a bound `source` only.
- A line that is already runs (its `text` is an array: a wire line, which a normalised view is
  made of) has each run stripped the same way, keeping its styles, so no author puts an escape on
  the wire through runs, and a normalised view normalises to itself.
- A line that is not a line (a string, a `text` that is not text, a tone that is not one, an
  unknown key, a text over 4,000 characters) is refused with an issue at `lines.<i>` or
  `lines.<i>.<property>`; the other rules' issues are still not reported for that view, since the
  tree is not complete.
- Work is bounded: it stops after the 501st line, which the wire check then refuses as `too_big`
  at the log.
- A log with a `source` is the wire log, left as it is.

**What this does not cover:** strings in other fields (a `text`'s content, a `kv` item, a
`button`'s label, a section title) keep whatever characters they hold on the wire, ESC, OSC and
bidi controls included. Only a log is raw output. `viewText` makes every string
it prints safe, and a UI draws text, not escapes; if a rule for other fields is wanted it is one
more rule in the list.

## Determinism and the catalogue

The same input and catalogue minor give the same output. A change to a rule is meant to be a
catalogue change (spec §4.6); review keeps that, the guardrail below only shows the change of
output. `normalise/__tests__/golden/normalised-<major>.<minor>.json`
holds the output of every fixture (`testing/normalise-fixtures.fake.ts`: each escape class, the
line and run rules, wire lines, nesting and each way a refusal is reported, and
`testing/markdown-fixtures.fake.ts`: one or more for each row of the markdown table above, and
each way a markdown is refused) for the current
`CATALOGUE_VERSION`, with the fingerprint of the `CATALOGUE_CHANGELOG` entry it was recorded for.
`normalise-golden.test.ts` fails when the output of a fixture changes, when there is no file for
the current version, and when a file's version or fingerprint is not an entry of the changelog.

To change what normalisation does: change the rule, add or update the changelog entry in
`@sheavly/protocol` (before the first public release the newest entry is updated in place; after
it, a new entry and a bumped `CATALOGUE_VERSION`, which asks for a new golden file), and
re-record with `npx vitest run -u normalise-golden` from `packages/ui`.

**What that enforces, and what it does not.** It enforces two things: a changed normalised output
fails until the golden file is re-recorded (in CI `toMatchFileSnapshot` never writes, so a
mismatch fails; the diff of the file is the change), and a golden file must match a catalogue
version of the changelog and that entry's fingerprint (a catalogue change, which changes the
fingerprint, needs the golden re-recorded; a version bump needs a new file). The fingerprint is of
the protocol's view **schemas** (and `viewText` and the SGR rule), not of this package's rules, so
it does **not** tie a change that touched only the normaliser to a changelog entry: such a change
re-records under the same entry with `-u`, silently. Review is what ties it to an entry, as it is
the only guard of an entry edited in place before the first release.

## Not here

Diffs (#697), a rule to add to the list; markdown for stored views (the client never expands
markdown: a stored view is already core components); the host's checks against
the extension's manifest (declared actions, view kinds, surfaces, `danger` only inside a
`confirm`), the fold check and the `ExtensionUiError` that carries these issues, all the host
wiring of #679, where `normaliseView` becomes the middle of the host's pipeline.
