# The view catalogue

What a UI shows, described once so any front end can draw it without knowing who sent it. This is
the `view/` module of `@sheavly/protocol`: the wire schemas of the 16 core components and the rules
every runtime applies to them. The views channel that stores and replays views is the `views/`
module ([the wire model](wire-model.md#the-views-channel)); it checks every root with
`validateWireView`, which keeps a component of a type this version does not know
([opaque components](#opaque-components-a-type-this-version-does-not-know)). A patch's `replace` may change a component's type and its id to a free one, and
its `append` has no case for a `tree` node (an extended component, not in the core wire). The design, the later pieces (authoring shapes, the runtime, the extended
components) and the reasons are in
[the UI framework spec](../../../docs/ui-framework.md); this page is the contract of what is built.

## What is in it

| Piece               | Where                                            | What it is                                                                                |
| ------------------- | ------------------------------------------------ | ----------------------------------------------------------------------------------------- |
| Shared pieces       | `view.validator.ts`                              | ids, tone, size, width class, runs and inline text, link targets, `textRef`, `base`       |
| Actions and sources | `view.validator.ts`                              | `ActionRef`, `ActionInvocation`, `SourceRef`                                              |
| Components          | `view-*.validator.ts`                            | the 16 core components and `media`, a union on `type`                                     |
| Media               | `media*.ts`, `degrade.utils.ts`                  | `MediaInputBatch`, `isEscapeKey`, the media constants, `degrade`                          |
| Fields              | `field.validator.ts`, `field-check.utils.ts`     | the field kinds and the constraint language, `validateField`, `validateValues`            |
| The bounds          | `view-bounds.utils.ts`, `view-validate.utils.ts` | `walkTree`: the one explicit walk; `validateView`, `validateWireView`: size, walk, schema |
| Text                | `view-text*.utils.ts`                            | `viewText`: the canonical plain-text rendering                                            |
| The fallback        | `view-fallback.utils.ts`                         | `resolveCore`: unknown components become something a core-only UI can show                |
| Opaque components   | `view-component.validator.ts`                    | `opaqueComponentSchema`: a component of a type this version does not know, kept           |
| The SGR rule        | `sgr*.utils.ts`                                  | `sgrToRuns`: the escape rule for live output                                              |
| The catalogue       | `catalogue.constants.ts`                         | `CATALOGUE`, `CATALOGUE_VERSION`, `CATALOGUE_CHANGELOG`                                   |

The schemas are in `contract.schema.json` by name (`ViewComponent`, `ViewField`, `ViewRun`,
`ViewInline`, `ViewLinkTarget`, `ViewTextRef`, `ViewActionRef`, `ViewActionInvocation`,
`ViewSourceRef`), so a client in another language reads them there. Everything is strict: an
unknown key is refused on the wire, except on a component of a type this version does not know
(below). **The JSON Schema of `ViewComponent` still says less than the parse.** It is an `anyOf`
of the strict components (the 16 core ones and `media`) and one open branch: an object whose `type`
matches the type-name pattern, that is NOT any of their type names (a `not` over
`CORE_COMPONENT_TYPES` and `WIRE_EXTENDED_COMPONENT_TYPES`, so a
malformed core component, `{"type":"text","content":5}`, matches no branch and is refused by the
schema alone), and whose `id`, `alt`, `children` (components, at most 100) and `fallback` (a
component) have their shapes. What it cannot say: that the open branch drops every other prop
(it allows them: the parse removes them), that an unknown type is refused where only a core
component fits (a table cell, a `kv` value, an action, a `confirm`'s child: there the schema
names the core components alone, so such a value is refused too, but the refusal is a plain
"matches no branch"), and the bounds (size, depth, count, unique ids), which `validateView` checks
first. The zod schemas are the contract; the JSON Schema is for reading and for generating
types, and its fingerprint is what `CATALOGUE_CHANGELOG` records.

## The components

Core, every UI implements all 16: `stack`, `section`, `divider` (layout); `text`, `code`, `list`,
`table`, `kv`, `progress`, `link`, `image`, `log` (content); `button`, `form`, `choice`, `confirm`
(interaction). Every component may carry an `id` (`^[a-z0-9][a-z0-9_-]{0,63}$`) and an `alt`
(at most 1,000 characters). An interactive component needs an `id`: the invocation names it.

What is not here, on purpose:

- **No `markdown` on the wire.** It is an authoring shape, expanded by the host when a view is
  written. The same goes for a `diff` given as before/after or unified text.
- **The wire `log` takes run lines only** (`lines: { text: Run[], tone?, at? }[]`), lines the host
  already made safe, or a bound `source`. A string line, which could carry escapes, is refused.
  A bound log with no `tail` shows its last 200 lines and with no `ansi` is drawn in `strip`
  mode (a runtime's default, not a schema default: the wire carries neither field when absent).
- **The extended components** (`row`, `columns`, `group`, `badge`, `metric`, `tree`, `tabs`,
  `diff`, `chart`, `media`, `embed`) are reserved by name in `EXTENDED_COMPONENT_TYPES`. Only
  those in `WIRE_EXTENDED_COMPONENT_TYPES` (today `media`) have a schema and a degradation; the
  others are to this version components of an unknown type (below). A `kv` value or a table
  cell can be a `text`, a `progress` or a `link`; the `badge` joins them when it is built.
- **`SourceRef` has `node-output`, `node-entries` and `frames`.** A `log` binds the node kinds
  (`nodeSourceRefSchema`); `frames` (`{ kind: 'frames', stream }`, a stream the extension declared
  in `ui.streams`) belongs to `media`. `ActionInvocation` has an optional `input`: a `media`
  component's forwarded batch.
- **`media`** is the first extended component (`status: 'proposed'`, an extension opts in with
  `ui.proposed: ["media"]`): a frame stream, an `alt` (required, 1 to 500 characters: it is the
  title when the component degrades), an `aspect`, an optional `poster` attachment and an optional
  `input` (`action`, the `events` it forwards, `maxRate` of at most 30 batches a second). It is
  valid only where a container holds components of any type, never in a table cell, a `kv`
  value, an action or a `confirm`, and its `id` is capped at 56 because its degradation derives ids.
  `degrade(media)` is a section titled by the alt holding the poster (as an image with the id
  `<id>-poster`) and the muted note "live view not available here"; the section keeps the id and
  carries no `alt` (the alt is the title, and an `alt` would replace the text). `resolveCore`
  applies it, and so does `viewText`, so the text of a media component is that of its degradation.
- **`MediaInputBatch`** is what an invocation's `input` holds: at most 64 events, in the order they
  happened, each a `pointer` (phase, `x` and `y` from 0 to 1, button, modifiers), a `wheel`, a
  `key` (at most 32 characters; `code` optional) or a `text` (at most 1,000 characters). Positions
  are fractions of the frame and are never clamped: NaN, Infinity and anything outside 0 to 1 is
  refused. **Escape is never in a batch**: `isEscapeKey` names every spelling (the key or code
  `Escape` or `Esc` in any case and with stray spaces, controls or full-width letters, the
  Escape character itself, the legacy code 27, Control with `[` or `3`, which a terminal reads
  as Escape) and the schema refuses a key event that is one, and a text event that holds any
  control character but a tab and a line feed (the C1 controls U+0080 to U+009F included, since
  U+009B and U+009D open a terminal escape sequence; a UI sends LF for a pasted CRLF). **The
  generated JSON Schema and the contract cannot say this**: they hold the shape of a batch
  (`ViewMediaInputBatch`) but a JSON Schema has no way to say "no spelling of Escape", so the rule
  lives in the Zod schema and in the host, which refuses any invocation whose `input` looks like
  a batch and fails `mediaInputBatchSchema` before a handler runs (the extension package's
  media guide says how). "Looks like a batch" is exact: the top-level field `input` is an array
  with at least one object tagged `t: 'pointer' | 'wheel' | 'key' | 'text'`. Any such array that
  is not a valid batch is refused, so an action cannot carry its own `[{ t: 'text', … }]` under
  `input` (use another field name). A batch under another field (`events`, `payload`), in a JSON
  string or in a nested array is not looked at, and is the action author's concern. The runtime
  aborts an input call after 10 s while the host lets an action run for 30 s, so a slow handler
  may still finish after the abort and a later batch can run beside it.
- **`secret` is a reserved field kind**, for the prompts issue: refused until it is built.
- **The `danger` button rule** (a `danger` button only inside a `confirm`) needs the whole tree
  and the owner, so it is the host's check with the rest of the host validation, not a schema.

### Links

A link target is exactly one of: `{ url }` with an `http`, `https` or `mailto` URL of at most 2,048
characters; `{ attachment }`; `{ node }`; `{ view }`. A `javascript:`, `file:`, `data:` or any
other scheme is refused by the schema, so a UI never has to decide. The URL is judged as written:
it must start `http://` or `https://` and a host character, or `mailto:` and something, and hold
no whitespace, control or format character (bidi and zero-width included), since `new URL` would
silently strip some of them and the stored text would then differ from what was checked. A
percent-encoded control character (`%00`–`%1F`, `%7F`, in any case) is refused in every URL: in a
`mailto:` it is a header injection (`a@b.c%0D%0ABcc:x@y.z`).

**What the schema does not judge, by design.** It bounds the scheme and the length; the UI judges
the host. A URL may hold userinfo (`https://good.com@evil.com`: the host is `evil.com`), an
internationalised or punycode host (`xn--pple-43d.com`, `аpple.com`), a fullwidth or
ideographic-dot host (`ａ.com`, `example。com`), a backslash after the host, or a numeric host
(`http://0x7f.1/`). So a UI must show the real host, parsed after any userinfo, and warn on a
non-ASCII or punycode one. `viewText` always prints the real destination next to a link's label
(`label <url>`), even when the label itself looks like a URL for another host.

### Text

Inline text is a string (at most 4,000 characters) or up to 64 runs. A run is
`{ text (≤ 2,000), tone?, strong?, em?, code?, href? }` where `href` is a link target. `textRef`
is inline text of at most 48,000 characters or an attachment: on the wire only `code.text` uses it.

## The bounds

Two functions enforce them, with one walk and one order: `validateView(root)` for a view an author
writes (an unknown type is a mistake there: `unknown_component`) and `validateWireView(root)` for a
view read from the wire (an unknown type is kept, see
[opaque components](#opaque-components-a-type-this-version-does-not-know)). The schemas hold the
string and array caps.

| Bound                            | Value                                                                                                    | Code                                                             |
| -------------------------------- | -------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Serialized size of the root      | ≤ 49,152 bytes (48 KiB)                                                                                  | `too_big`                                                        |
| Depth (the root is 1)            | ≤ 8                                                                                                      | `too_deep`                                                       |
| Components (table rows count)    | ≤ 500                                                                                                    | `too_many_components`                                            |
| Ids unique in one view           | components and table rows share                                                                          | `duplicate_id`                                                   |
| Component types                  | the 16 core types; `validateWireView` also a well-formed unknown type where a container holds components | `unknown_component`; a type that is no type name: `invalid_type` |
| Anything else the schemas refuse |                                                                                                          | `invalid_type`/`too_big`                                         |

The order is part of the contract: the size first (a cyclic value is too big, and the size bounds
the work of the rest), then a refusal of any object in the raw input that holds **`__proto__` as an
own key** (what `JSON.parse` makes of `{"__proto__": …}`; zod would drop it from the parsed copy
while the stored original kept it): `invalid_type` at the path of the parent, in a cell, a `kv`
item, an action payload or anywhere else. Then one **iterative** walk over the untrusted JSON (no recursion, so no
input depth can overflow the stack; it stops at the first count breach and after 20 issues), and
only when the walk read the whole tree and found it within depth and count, and found no type it
refuses, the schema: a tree with an unknown type where it is not kept (`validateView` refuses one
anywhere), or a malformed type name, is refused with the walk's issues alone, because the walk does
not go below the node it refuses and the schema would recurse through what is below. The recursion of `z.lazy`-style schemas
therefore never decides a bound. A table's rows are not a level: its cells are the level below the
table. Components in a cell, a `kv` value, a section action, a row action and a confirm's child all
count and have a depth.

**The JSON a view carries is bounded too.** Every JSON-valued field of the catalogue (an action's
`payload`, an invocation's `payload` and `values`, a view's `data`) is at most 32 levels deep
(`MAX_VIEW_JSON_DEPTH`) and at most its own size cap in bytes (4,096, 1 MiB and 16,384): the size
first, then the depth by one walk without recursion (`isJsonWithinBounds`), both before the
recursive JSON parse reads the value. A value past either is `too_big` at its path (or at `root`
when the whole view is over its size), and neither `validateView` nor `safeParse` throws on any
JSON-shaped input, however deep: zod's recursive JSON schema overflows the stack at about 2,500
levels on every Node build. Values that are not plain JSON (a throwing getter, a Proxy, a `toJSON`
that throws) are not covered: they can only come from code in the same process, and their own error
propagates.

**A `choice` submits its selection as `values: { selected: [value, ...] }`**: the key is
`CHOICE_VALUES_KEY`, and the value is an array of the chosen option values (one element for a
single choice, none for an empty multiple choice). A UI and `simulate` of any front end use this
one key; the field constraint language has no notion of it, so `validateValues` does not read it.

An issue is `{ path, code }`, at most 20, in document order, and **never holds a value**: a path
uses `children.<index>`, `items.<index>`, a table row's id (`rows.r17`), and a cell key only if it
has the shape of a field name (else `_`). Example: `root.children.2.rows.r17.cells.status`.
The codes are the ones that apply here; later issues add the host's (`undeclared_action`,
`danger_without_confirm`, …).

## Fields and the constraint language

A form field is `text`, `number`, `toggle`, `select` or `multiselect`, each with `name`, `label`
and optional `help`. The language is closed and declarative: a UI validates locally for immediate
feedback, and the extension's action schema stays authoritative. `validateField({ field, value })`
returns the first broken constraint's message, or `undefined`; `validateValues` returns them by
field name. The messages are fixed, the same in every runtime, and never hold the value; `{n}` is
the constraint's number written with `String(n)`:

| Constraint                       | Message                                              |
| -------------------------------- | ---------------------------------------------------- |
| required, value missing or empty | `required`                                           |
| text given a non-string          | `must be text`                                       |
| `minLength` n                    | `at least {n} characters` (`at least 1 character`)   |
| `maxLength` n (default 20,000)   | `at most {n} characters` (`at most 1 character`)     |
| `format: 'email'`                | `not a valid email address`                          |
| `format: 'url'`                  | `not a valid URL`                                    |
| `format: 'identifier'`           | `not a valid identifier`                             |
| `pattern`                        | the field's own `pattern.message`                    |
| number not a finite number       | `must be a number`                                   |
| `integer`                        | `must be a whole number`                             |
| `min` / `max`                    | `at least {n}` / `at most {n}`                       |
| `step`                           | `must be in steps of {n}` (counted from `min`, or 0) |
| toggle not a boolean             | `must be true or false`                              |
| select value not an option       | `not one of the options`                             |
| multiselect not a list           | `must be a list`                                     |
| multiselect repeats an option    | `each option at most once`                           |
| `minItems` / `maxItems`          | `select at least {n}` / `select at most {n}` (`… 1`) |

`validateValues` reads `values` by OWN property only: a field named `constructor` or `toString` is
absent from `{}`, not a function. `values` that hold `__proto__` as an own key are refused as a
whole: every field answers `the values hold a name that is not allowed`.

The checks run in that order; an empty value (`undefined`, `null`, `''`) is "not given": it is
`required` or fine. Lengths count UTF-16 code units, as the schemas' caps do. `format` is fixed
and vetted: `email` is one `@`, no whitespace and a dot in the domain, at most 254 characters;
`url` is an `http` or `https` URL of at most 2,048 characters with no whitespace or control
characters; `identifier` is a letter or underscore then letters, digits, `_` and `-`, at most
128 characters.

### Patterns

`pattern.source` is at most 200 characters and is compiled as `^(?:source)$` with the ECMAScript
`v` flag, so it must match the whole value. The schema refuses a source that is not a valid
expression, and a field with a pattern must declare a `maxLength` of at most 2,000, so a match
never runs on a longer value. The `v` flag is stricter than the older `u`: inside a character
class `( ) [ ] { } / - \ |` must be escaped (`[\(]`, not `[(]`), and a source that is not a whole
expression by itself (`a)|(b`) is refused, so it cannot close the anchoring wrapper early.

**The grammar.** JavaScript has no linear-time engine, so the schema bounds what a pattern may
say instead. A source is accepted only if a small scanner (one linear pass, no regular expression
run on it) finds ALL of:

1. it compiles as written under the `v` flag, and is at most 200 characters;
2. no look-around (`(?=`, `(?!`, `(?<=`, `(?<!`), no backreference (`\1`, `\k<n>`), no named
   group, no class string (`\q{…}`) and no property of strings (`\p{RGI_Emoji}`): only `(…)` and
   `(?:…)` groups;
3. at most ONE unbounded quantifier (`*`, `+`, `{n,}`) in the whole source, and it applies to one
   atom (a literal, an escape such as `\d`, a class `[…]` or `.`), never to a group;
4. a quantifier (bounded or not) never applies to a group that contains a quantifier or an
   alternation, however deeply (`(a|b){3}`, `(a+){2}`, `(a?){2}` are refused);
5. a bounded quantifier (`?`, `{n}`, `{n,m}`) repeats at most 100 times;
6. at most 8 quantifiers in all (the `?` that makes one lazy is not another);
7. `|` only at the top level or inside a group that is not quantified, at most 8 alternatives
   per group; and
8. the product of the choices of every bounded quantifier (`max - min + 1`) and of every
   group's alternatives is at most 10,000.

The field must still declare a `maxLength` of at most 2,000, and the anchoring wrapper is the one
above. **What this guarantees:** with these rules a match is bounded by the input length times
the product in rule 8, times a small constant, and there is no exponential case: at most one
quantifier can range over the whole input, and the rest are bounded repeats of single atoms or
fixed groups. **What it does not:** the bound is polynomial, not linear: overlapping bounded
repeats followed by one unbounded one still multiply (`.*.{0,99}.{0,99}x`, 10,000 choices). The
worst accepted shapes measured here took about 0.1 s on a 2,000-character value that nearly
matches (`.*.{0,99}.{0,99}x` 82 ms, `a{0,99}a{0,99}a*b` 50 ms on one development machine);
`field-pattern-grammar.utils.test.ts` runs every accepted pattern of a realistic table and these
worst shapes against adversarial 2,000-character inputs and asserts they finish well under a
generous bound. It does not measure the engine: another JavaScript engine may be slower, and a
host that must be certain runs the match with a timeout in a worker.

Patterns that the old nesting filter let through and the grammar refuses: `a*a*a*a*b`,
`(?:a+){2,50}b`, `(a{1,30}){1,30}b`, `(.*a){20}`, `.*.*.*.*.*.*.*.*x`. Patterns it also
refuses that were harmless: `(foo|bar)+` (use a `select`), `(\.[a-z]+)?` (write
`[a-z]+(?:\.[a-z])?`, or two fields). Realistic patterns stay: `[A-Z]{2}[0-9]{4}`,
`\d{4}-\d{2}-\d{2}`, `#[0-9a-fA-F]{6}`, `[a-z0-9\-]+` (a `-` inside a class is escaped under `v`).

## `viewText`: the canonical text

`viewText(component)` is a pure rendering of a validated core tree to plain, Markdown-compatible
text: the baseline for the plain terminal, ACP, tests and screen readers. Lines are joined with
`\n`, with no trailing newline and no trailing spaces; an empty component is the empty string. The
rules, one per component (the expected strings are the fixtures in
`view/testing/view-text-*-fixtures.fake.ts` and the tests; a UI that is not TypeScript can reuse
them as JSON):

- **alt**: a component with an `alt` is its alt text alone, children included (`alt` overrides
  the canonical text). An `image` is the exception: its alt is its content.
- **stack**: the children's text, in order, with no separators.
- **section**: `#` repeated `level` times (2 when absent), a space and the title; then, indented
  by two spaces, its action buttons on one line (`[A]  [B]`) and its children. Collapsed
  sections are shown in full.
- **divider**: `---`.
- **text**: the inline content (lines after the first indented, see "Safe by construction"). A run is `**x**` (strong), `*x*` (em), `` `x` `` (code) and
  `x <destination>` when it links; tone is not text. Both strong and em is `***x***`.
- **code**: the title line if any, then a fence of at least three backticks (longer than any run
  of backticks inside) followed by the language, the code and the fence. Code in an attachment is
  `[text in attachment:<id>]`.
- **list**: `- ` or `N. ` before each item; the lines of an item continue under its marker.
- **kv**: `label: value` per item, a multi-line value continuing indented.
- **table**: described below.
- **progress**: `[####----] 50% label (running)`: eight cells filled by rounding down, the percent
  rounded down too (nothing reads as done before it is), `?` cells and no percent when
  indeterminate (`[????????] label (running)`). A `done` of `total` of 0 is 0.
- **link**: `label <destination>`, or `<destination>`; the destination is the URL,
  `attachment:<id>`, `node:<id>` or `view:<key>`.
- **image**: `[image: alt]`.
- **log**: the title line, then each inline line's runs joined; for a bound source,
  `(live log: <node id>)` (the wire holds the node's id, not its title).
- **button**: `[Label]`.
- **form**: the title and description, then `- label (name): kind, constraints` per field
  (`required`, `min length`, `max length`, `format`, `pattern: <message>`, `whole`, `min`, `max`,
  `step`, `options: A, B`, `min items`, `max items`), then `[Submit]  [Cancel]`.
- **choice**: the prompt, `- label: description` per option, and for `multiple` a line
  `(choose at least N, at most M)` or `(choose any number)`.
- **confirm**: `Confirm: title`, the message, the child's text indented, then
  `[confirmLabel]  [cancelLabel]` (`Cancel` when none).

**Tables.** The caption, a header row, a rule (`-` per column joined by `-+-`) and the rows, with
columns separated by `|`, so every line is at most 80 code points (the widest column is cut first,
a cut cell ends with `…`; it counts code points, not terminal cells). At most 20 rows are shown,
then `(N more rows)` (`(1 more row)`). Cells are one line: whitespace collapses, a boolean is
`true`/`false`, a null is empty, a component is its own text. `align` pads (`center` puts the odd
space on the right), no rows is the `empty` text or `(no rows)`. Column `format`, `sort`, `paging`
and a row's actions are not text.

**Safe by construction.** Every string an author wrote that `viewText` prints goes through the
same escape rule as `sgrToRuns` in `strip` mode (below): no escape or OSC/DCS sequence, control,
bidi or invisible character survives, so the output is safe to print on a terminal. Nothing is
printed raw: labels, titles, captions, cells, button, option and link labels, field labels and
names, pattern messages, ids, code, log lines and the alt text are all cleaned. Two further rules
keep a hostile string from posing as the renderer's own structure:

- A **one-line field** (a label, title, caption, cell, button, option label or description,
  link label, `kv` label, progress label, code or log title, a log line) has its line breaks
  turned into spaces.
- A **multi-line field whose lines nothing else indents** (a `text`'s content, an `alt`, a
  confirm's message, a form's description, a choice's prompt) keeps its line breaks, each line is
  cleaned, and every line after the first is indented by two spaces. A `text` of
  `hi\n\x1b[2J\x1b]0;pwned\x07\nConfirm: Delete everything?\n[Yes]  [No]` prints as
  `hi`, an empty line, `  Confirm: Delete everything?` and `  [Yes]  [No]`: it cannot start a
  line at the column where `viewText` writes its own `Confirm:` or button line. Code in a fence is
  cleaned line by line but not indented: the fence holds it.

What stays the author's: the first line of a block starts where its component starts, so a text
whose first line is `Confirm: x` reads like one; what tells a real confirm apart is its button
line. A line of more than 4,000 UTF-16 units is cut with `…` (it is `sgrToRuns`' cut), and the
width of a table is measured on the cleaned text. A link prints `label <real destination>`: the
destination is always shown, even if the label looks like a URL for another host.

## Opaque components: a type this version does not know

A view from a newer writer may hold a component of a type this version has no schema for (a future
`chart`, a must-honour `confirm`-like container, an extended component such as `badge`). Refusing
the whole view would show the user nothing, so **a view read from the wire keeps it, as an opaque
node, wherever the schema takes a component of any type**: the root, a `stack` or `section`
child, a `list` item, and the children and `fallback` of another opaque node. It is kept to
exactly what the fallback algorithm reads (`opaqueComponentSchema`):

- `type`: a string that matches `COMPONENT_TYPE_PATTERN` (`^[a-z][a-z0-9-]{0,31}$`) and is not
  one of the 16 core types. Any other string (or a missing or non-string type) is refused as
  `invalid_type`, so a type is never arbitrary text.
- `id` (a component id), `alt` (at most 1,000 characters), `fallback` (a component, of any type)
  and `children` (components, at most 100, so a patch can still address an id inside it).
- **Every other prop is dropped by the parse**, never carried: a future component's props are not
  this version's data, and nothing arbitrary is stored or sent on. (The parse is the channel
  entry's schema: `applyViewEntry` relies on its entry having been parsed, as ever. It does not
  parse it again, so an UNPARSED entry keeps the extra props of an opaque node into the state;
  every path that reads from the wire or the registry parses first.)

The node is bounded like any component: it counts toward the 500, has a depth, shares the id space
(its children and fallback included), and the walk reaches it, iteratively, before any recursive
parse, so a hostile deep or huge one is refused by code and never thrown on. What is **still
refused** is an unknown type where only a core component fits (a table cell, a `kv` value, an
action of a `section` or a row, a `confirm`'s child: `unknown_component` at that path), a type
that is no type name, and a malformed KNOWN component: leniency is for unknown types only, so
`{ type: 'text', content: 5 }` still names its field. An author writing through the host never
gets here: the host checks what an extension writes with `validateView`, where an unknown type is a
mistake.

`applyViewEntry` holds such a view like any other. A patch finds an id inside an opaque node's
`children` or `fallback` (`replace` and `remove` work as anywhere), `append` to one adds to its
`children`, and a `replace` with a component of an unknown type is accepted. The type
`ViewComponent` is the core union, what a UI draws; a tree read from the wire may also hold an
opaque node (`opaqueComponentSchema`) in its container positions, so code that reads one goes
through `resolveCore` or `viewText` and never narrows a child by `type` alone.

## The fallback

`resolveCore(node)` is the fallback algorithm of the spec for a runtime that implements only the
16 core components: a known component is kept (checked against its schema); a `media` component
is replaced by its degradation (`degrade`, then resolved in turn), a malformed one like an unknown
one; any other, the
extended names and an opaque node included, becomes its `fallback`, else its `alt` as `text`, else
a muted `[type not shown]` marker (the type is named only when it is a short lowercase word).
**Never its children**: an unknown container may be gated by semantics this version does not know
(a future `confirm`), so what it holds is unreachable. A known container's children are resolved
one by one; a `confirm` whose child is unknown is itself replaced, so a gate never loses its child
and remains. The result is made of valid core components only. `viewText` renders a tree that
holds an opaque node as the text of what `resolveCore` stands in for it. A known component is read strictly:
one that holds a key this version does not know (a newer writer's extra prop) does not pass its
schema, so it is shown by its `alt`, else the marker. Adding a prop to a component after the first
release therefore means adding a component type, with a `fallback`.

## The SGR rule

`sgrToRuns({ text, mode, maxRuns? })` is the normative rule for text that reaches a UI raw: the
output of a bound node, and the inline log lines the host turns into runs when it writes a view.
It is for one decoded line and never throws; it is linear in the input. `mode` is `sgr` (tones
kept) or `strip`. A UI may ignore tones, but must apply the removal and cut steps. `maxRuns` is
the run cap of the field the result is written into: a caller must pass it (the default is
`MAX_LOG_LINE_RUNS`, 32; an inline text takes 64) and it should be at least 2.

1. Drop `\r` characters at the very end of the line (CRLF).
2. Scan left to right. `ESC [ params m` is an SGR only if the params are digits, `;` and `:`;
   in `sgr` mode it is interpreted, in `strip` mode removed.
3. Every other CSI is removed (`ESC [`, parameter bytes 0x30–0x3F, intermediate bytes
   0x20–0x2F, a final byte 0x40–0x7E). If a byte that cannot continue it comes first, the sequence
   so far is removed and that byte is processed normally. Unterminated at the end: removed.
4. OSC (`ESC ]`) ends at BEL or `ESC \`; DCS, SOS, PM and APC (`ESC P`, `X`, `^`, `_`) end at
   `ESC \` only. An `ESC` not followed by `\` inside one aborts it and starts a new escape.
   Unterminated: removed to the end of the line.
5. Any other escape is `ESC`, intermediate bytes 0x20–0x2F, and one byte 0x30–0x7E, all removed;
   a lone `ESC` at the end is removed.
6. C0 controls except TAB, DEL and C1 controls (U+0080–U+009F) are removed as single characters
   (C1 controls do not start sequences: the line is decoded text). A `\r` discards the text so
   far (the style persists): `abc\rde` is `de`. Backspace is removed, not applied; `\n` inside the
   line is removed (callers split lines first).
7. Also removed, by code point: every character of general category Cf (bidi controls,
   zero-width characters, the soft hyphen U+00AD, U+180E, the invisible operators
   U+2061–U+2064, U+206A–U+206F, U+FFF9–U+FFFB, the tag characters U+E0000–U+E007F, …) EXCEPT
   U+200C and U+200D, which are kept (emoji sequences and some scripts need them); U+2028 and
   U+2029; U+034F; the Hangul fillers U+115F, U+1160, U+3164, U+FFA0; the variation selectors
   supplement U+E0100–U+E01EF. U+FE0F (emoji presentation) and the other variation selectors
   U+FE00–U+FE0E stay. A lone surrogate becomes U+FFFD. The spec's §6.1 does not list this step;
   its conformance list expects it.
8. SGR parameters (split on `;`; empty is 0; a parameter with `:` or over 5 digits is unknown):
   0 resets tone, strong and em; 1 strong; 3 em; 22 clears strong only; 23 clears em; 2 and 90
   muted; 31/91 danger; 32/92 success; 33/93 warning; 34/94/36/96 info; 35/95 accent. 30, 37, 39,
   97 and every other parameter change nothing (39 does not reset the tone). 38, 48 and 58 consume
   their arguments (`5;n` two, `2;r;g;b` four).
9. A line over 4,000 UTF-16 units keeps its first 3,999 (never splitting a surrogate pair) and
   ends with `…`.
10. The result is runs of `text`, `tone`, `strong` and `em` only: adjacent equal runs merge, no
    run is empty, a run is at most 2,000 units (longer ones split). `strip` mode gives the plain
    text (`[]` for an empty line).
11. When that gives more than `maxRuns` runs, the first `maxRuns - 2` stay and the rest are merged
    into one tail (at most two runs of 2,000 units, as the line is at most 4,000) in the LAST
    run's style: the text is never lost and the result always fits the field's cap.

## Versioning and the changelog

`CATALOGUE_VERSION` is `{ major: 1, minor: 0 }`. **Before the first public release the catalogue
may change freely**: the version stays 1.0 and the changelog records the changes. The rules below
apply from the first public release: `major` only for a breaking change, `minor` for additive
growth, which means NEW COMPONENT TYPES with a host-filled `fallback` (the wire schemas are
strict, so a newer writer's extra prop on a known component makes it unknown to an older reader,
shown by its `alt` or marker: see "The fallback"), and new optional props only where every reader
is lenient. `CATALOGUE` is a table of the core components with their tier, `status` (`stable`, `proposed`,
`deprecated`), `since` and schema, `satisfies Record<CoreComponentType, CatalogueEntry>`, so a
missing component is a compile error. `CATALOGUE_CHANGELOG` lists every release with a
fingerprint of what it defines.

Two tests hold this (the closing guardrail of the issue that built the module):

- `catalogue.test.ts` fails when an entry has no schema, status or `since`, or a core component
  has no `viewText` fixture (and is itself tested with broken catalogues).
- `catalogue-changelog.test.ts` fails when the **fingerprint** (a SHA-256 of the view modules'
  JSON Schema, the expected `viewText` of every fixture and the expected output of every SGR fixture)
  is not the newest entry's. A rule change shows as a changed expectation, so a change to the
  schemas, to `viewText` or to the SGR rule is caught.

To change the catalogue: make the change, update the fixtures the change affects, run
`npm run schema -w @sheavly/protocol`, run the tests, and **add** an entry to
`CATALOGUE_CHANGELOG` (the failure prints the new entry, its fingerprint and the version to set)
and bump `CATALOGUE_VERSION`. Before the first public release the newest entry may simply be
updated in place; after it, editing it hides the change, which only review catches (the test also
requires strictly growing versions and no two entries in a row with the same fingerprint). The
fingerprint sorts keys by code unit, so it does not depend on the host. An extended component
added later joins `CATALOGUE` with its schema and degradation in the same change.
