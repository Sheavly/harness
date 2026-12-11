# Views in the terminal

The terminal draws the 16 core components of the view catalogue (`@sheavly/protocol` `view/`) with
Ink, in `src/views/`. This page says how each is drawn, what is bounded, and what the frame
around every view does and does not guarantee. The drawing lives in `*.component.tsx` files, one
per component, and `terminalCatalogue` (`terminal-catalogue.utils.ts`) holds all 16: leaving one
out does not compile.

The Ink chat draws the views of a conversation's transcript surface in its footer
(`LiveViews`, placed by `react-screen/views-footer.service.ts`) and writes each to the scrollback
once it is done; a view anchored to a node has a `↳` row naming the node's card (the card the
extension anchored to, shown with the card's own title: the extension chose the anchor and may
name any node, so the row is no claim of ownership). Its status
views and notifications are segments of the status line (text through `views/status-text.utils.ts`),
and its panels are listed and drawn on demand by `/views` (`views/panel-list.utils.ts`; the block
goes through the same catalogue and frame) ([chat](chat.md), "Extension views"). The `classic`
screen draws them the same way, through the same footer, and `follow` draws the ones anchored to
the followed node in that footer; the plain line chat has no footer and prints each view once as
text (`drawViewsAsText`, see below). What exists is the catalogue, the frame, the environment, a
helper that builds the provider tree (`terminalViews`), `LiveViews`, `textOfViews`,
`drawViewsAsText`, and tests.

## The pieces

| Piece                                    | What it is                                                                                                                                                                                     |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `terminalCatalogue`                      | The `Catalogue<ReactNode>` of the 16 core components.                                                                                                                                          |
| `terminalFrame`                          | The attribution frame given to `UiRuntimeProvider` (spec §8.3). Required by the provider; every view is drawn inside it.                                                                       |
| `ViewEnvironment`                        | The screen's `columns`, palette and `NO_COLOR` for every view below it. The screen passes them again on a resize.                                                                              |
| `terminalViews({ runtime, columns, … })` | The tree an app draws views in: the environment, the provider with the catalogue and frame, and a `failed` node. The app owns the runtime.                                                     |
| `textOfViews(runtime)`                   | The runtime's text UI (`renderTextUi`) escaped by `plainTerminalText`: every view under its attribution label, no styling. No screen calls it; the plain chat draws through `drawViewsAsText`. |
| `testing/ink-mount.fake.ts`              | `mountInkWith`, the mount `runConformance` takes: Ink's `renderToString({ columns })` through the real provider and `Surface`.                                                                 |

The runtime's width class is fixed when the runtime is created, and it decides structure (a
narrow surface loses priority 3 table columns, a `kv` stacks). The environment's `columns` decide
cutting. The terminal's own measure of a width is `widthClassOf(columns)`: under 60 columns
`narrow`, from 60 `medium`, from 120 `wide` (`NARROW_BELOW_COLUMNS`, `WIDE_FROM_COLUMNS`). An app
that creates the runtime from the screen's columns keeps the two in step; after a resize across 60
or 120 it must create the runtime again, or the structure keeps the old class.

## What the frame guarantees

Every view is drawn by `ViewFrame` inside the provider's `frame`, so an extension's view cannot
leave without it. `terminalFrame` draws

- a header, `⬡ owner — title`, built from the `attribution` the runtime computed (`owner`,
  `title`) and never from what the view holds, so a view cannot draw a header of its own above its
  content;
- the owner whole: it wraps over rows and is never cut, while the title is escaped and cut with
  `…` to about two rows (`TITLE_ROWS`, 2);
- the harness, an extension and an extension named `harness` apart, by text (`⬡ harness`,
  `⬡ name`, `⬡ extension harness`), not by colour alone;
- a gutter (Ink's left border and one cell of padding) on every row of the body, wrapped rows and
  rows after a line break included, so a forged `⬡ harness — approved` in a text node is body text
  behind the gutter, under the true header.

It does not guarantee more than that:

- It cannot protect against a component that hands Ink a raw string in a `<Text>` of its own.
  `ViewText`, `ViewRow` and `ViewPaintedRow` take `SafeText` (below), so a raw string does not
  compile there, and lint keeps the rest in line (see "What lint confines" below): only six files
  of `views/` import Ink's `Text` (`ViewLink`, `InlineRuns`, the frame header and the divider draw
  in a `<Text>` of their own, from text this module escaped), and a cast to `SafeText` is written
  in the producer file only. What lint cannot see is the residual, and review's.
- It does not tell two extensions apart that choose the same name, and the name `harness` is not
  reserved (#720): `⬡ extension harness` is the defence in depth.
- It does not bound the height of a view: each component bounds its own rows (table below), and the
  total cap belongs to where the chat places views: the footer gives live views at most a third of
  the screen's rows (at least 3), and a view written to the scrollback is cut at 200 rows, each
  with a last row saying `… N more rows`.

## The escaping rule

Strings reach a renderer raw (the runtime replaces components, not text). Every string a view
draws goes through the primitives in `safe-lines.utils.ts` (`terminalLine`, `terminalBlock`, built
on `plainTerminalText`): control characters, escape sequences, bidi controls, zero-width characters
and lone surrogates are drawn as visible `\u…` codes and never sent. A string is cut to a
maximum first (`limitChars`, 4000 characters, 64 runs), so a hostile view costs what a drawn one
costs.

The views' primitives go further than `plainTerminalText`, which the chat also uses and which is
unchanged: they also make visible the characters that draw blank or look like another, so a view
cannot pad a row with what looks empty. Per class:

| Characters                                                                                                                                              | Drawn as                                            | Why                                                                                               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| Hangul fillers `U+115F` `U+1160` `U+3164` `U+FFA0`, Braille blank `U+2800`, grapheme joiner `U+034F`, Khmer inherent vowels `U+17B4/5`                  | a code (`\u3164`)                                   | they draw nothing and are not space: only a code shows them                                       |
| private-use (`\p{Co}`) and unassigned (`\p{Cn}`) code points, variation selectors but `U+FE0E` and `U+FE0F` (`U+FE00-D`, `U+180B-D/F`, `U+E0100-E01EF`) | a code (`\ue000`; `\u{f0000}` past the first plane) | a font may draw anything or nothing; a selector changes what the character before it looks like   |
| every space separator but the ASCII space (`\p{Zs}`: `U+00A0`, `U+1680`, `U+2000-200A`, `U+202F`, `U+205F`, `U+3000`)                                   | one space, in a block, a line and rows alike        | it is only blank, and a view may draw blank: the same as `terminalLine` always did                |
| more than two combining characters in a row (`\p{M}`, Hangul vowel and final jamo, emoji skin tones)                                                    | the first two, then one `…`                         | one base with 3,000 marks is one cell wide and a screenful tall; coding each would be wider still |

`U+FE0E` and `U+FE0F` stay because they choose text or emoji presentation (`❤️` is drawn as the
emoji); a zero-width joiner is `\p{Cf}`, which `plainTerminalText` already shows as `\u200d`, so a
ZWJ family is drawn as its parts. Ordinary accents (`é` as `e` and `U+0301`), Devanagari, Thai and
Arabic marks up to two a base are drawn as written. `cutLine` therefore never returns more than a
base and two marks for a cell (one base and 3,000 marks at 10 columns is `a`, two marks and `…`,
4 characters, where it was 3,001). The class is defined once, in `links/links.constants.ts`
(`INVISIBLE_CHARACTER`, `COMBINING_CHARACTER`, `MAX_MARKS_PER_BASE`): `openableUrl` refuses a URL
that holds one of those characters, half of a surrogate pair, `U+FFFC`, or a run of marks longer
than a view draws, or that is longer than 4000 characters (`MAX_DRAWN_CHARS`, the length a view
draws whole), so the destination a reader sees is the one that opens.

The `code` view uses the same layer before the chat's own functions: each code line passes
`showLookalikes` (the views' layer, as a string) and then `escapeCodeLine` and the highlighter, which
are the chat's and unchanged, so a character the layer shows as a code is plain text to the
highlighter and its colour codes are never escaped. The title, the attachment note and the
`… more lines` note go through `terminalBlock`; the language is only read by the highlighter and
never drawn.

The result is typed. `SafeText` (`render/terminal-text.types.ts`) is a branded string, text whose
control characters are already visible codes. `plainTerminalText` (`render/terminal-text.utils.ts`)
is what makes it, and the only other maker is `trustedSafeText` in the same file, for text whose
every part is already safe or styling the terminal wrote (today: a highlighted code row, in
`codeRows`). `terminalBlock`, `terminalLine`, `terminalRows` and `cutLine` return `SafeText`, and
`ViewText`, `ViewRow` and `ViewPaintedRow` accept nothing else, so a raw string, and a template
string built from `SafeText` parts (which is a `string` again), is a compile error there: a
component escapes the finished text once, with `terminalBlock`. Props from the wire stay `string`
(wire data is untrusted) and become `SafeText` only by escaping. `safe-text.types.test.ts` checks
the refusal. A type cannot stop `'x' as SafeText`; lint does (next section).

### What lint confines

Six rules (`harness/no-safe-text-cast`, `harness/no-trusted-safe-text`, `harness/no-view-ink-text`,
`harness/no-view-ink-input`, `harness/no-view-output` and `harness/no-view-imports`, listed in
`packages/eslint-config/src/safe-text-confinement.js` and described in
`packages/eslint-config/docs/rules.md`) hold what the type cannot:

- a cast to `SafeText` (`as`, `<SafeText>x`, `as unknown as SafeText`, `as SafeText[]`) is written
  only in `render/terminal-text.utils.ts`;
- `trustedSafeText` is named only there and in `views/code-rows.utils.ts`, which styles escaped
  code;
- a file of `views/` imports Ink's `Text` (under any alias, or by re-export) only if it is one of
  `view-text` (the primitive), `view-link`, `view-runs`, `view-painted`, `view-frame` or `divider`;
  tests and fakes are exempt. Any other view draws text through `ViewText`, `ViewRow` or
  `ViewPaintedRow`, so adding a component does not add a raw `<Text>`;
- no file of `views/` imports an input hook (`useInput`, `useFocus`, `useFocusManager`, `usePaste`,
  `useStdin`, `useApp`) or Ink whole (a namespace, a default import, `export *`, `import('ink')`);
- no file of `views/` writes to `process.stdout`, `process.stderr` or `console`, or takes
  `process` or `console` as a value (`const p = process`, an argument, a property, a branch of
  `?:`): a view is drawn into the frame it returns. Tests and fakes are held to it too;
- the source of `views/` imports only `Box` and `Text` from Ink and only `visibleWidth` from
  `@earendil-works/pi-tui` (the names its files use today), and creates no host element by its tag
  (`createElement('ink-text')`, `<ink-text>`), and loads nothing by `require(...)`,
  `import x = require(...)` or `createRequire`. Tests and fakes are exempt from these lists: they
  render with `renderToString` and set the terminal's capabilities (`setCapabilities`). A link's
  OSC 8 is made by `linkedLabel` in `links/`, outside `views/`.

A new exception to any list is a reviewed edit of that file. Importing `SafeText` under another
name (`import type { SafeText as S }`) is refused. Not seen, and left to review: a cast through an
alias made by a declaration (`type E = SafeText`), `id<SafeText>(x)`, a value typed `any`,
`new Function`, `eval`, `Reflect.get(globalThis, 'process')`, an `ink-text` tag held in a variable, and an unescaped
string that reaches Ink by a route the selectors do not read (including a string handed to the
`<Text>` of a file on the list).

The only escapes the catalogue writes are its own: SGR styling (never under `NO_COLOR`) and
OSC 8 links. `conformance-ink-leaks.test.tsx` draws the injection fixtures with colour forced on,
removes those two shapes from the raw frame and expects no control, bidi or zero-width character
left. A second oracle, `views/testing/lookalike-characters.fake.ts` (written by ranges of its own,
not from the escaping's definition), also expects no blank-drawing or lookalike character and no
run of more than two combining marks, in the frames and in the URL of any OSC 8 link. The same
test poisons every text of each injection fixture with one hostile string for each class above
(including 300 emoji skin tones and 300 Hangul vowels) and draws them all; it adds a `code` fixture
of its own, as the kit has none. `code-lookalikes.component.test.tsx` draws each class in a code
line, the title, the language and the attachment note at 20, 40 and 80 columns, with colour and
without.

## Tones

A tone is told by a mark in text and, when colour is allowed, by a colour, so no tone depends on
colour alone (`NO_COLOR`, the colourblind theme, a monochrome terminal): `muted ·`, `accent ▸`,
`info ℹ`, `success ✓`, `warning ⚠`, `danger ✗`; `neutral` has none (`TONE_MARKS`). `info` has no
colour of its own in the theme (cyan stays for what can be acted on), so its mark is all that
sets it apart.

## How each component is drawn

| Component  | Drawing                                                                                                                                                                                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `stack`    | Children in a column; `gap` normal is one blank row, small and none are none. It adds no indentation.                                                                                                                                                         |
| `section`  | A bold title with `#` marks by level (`##` when none), actions as inert buttons, children set in 2 cells. A collapsible section has `▾` and is drawn open.                                                                                                    |
| `divider`  | A `─` rule as wide as the body.                                                                                                                                                                                                                               |
| `text`     | A tone's mark, then the text or its runs (strong, em, code, a link run with its destination). `small` is dim, `large` bold, `wrap: truncate` keeps each line to one row.                                                                                      |
| `code`     | An optional title, then rows `▌` (highlighted), line number, `│`, highlighted code; a long row is cut with `…` (a wrapped one may take 3 rows). Code in an attachment is named, not fetched.                                                                  |
| `list`     | `•` or right-aligned `1.` markers, items hanging under the marker.                                                                                                                                                                                            |
| `table`    | A grid with a header and a rule; see below.                                                                                                                                                                                                                   |
| `kv`       | Labels in a column beside their values on `medium` and `wide`; on `narrow` each label (ending in `:`) above its value, set in 2 cells. A label longer than its column is cut with `…`, a value is never cut.                                                  |
| `progress` | `[███░░░] 50% label (running)`: a bar of 4 to 20 cells, the number (`?` and a `▒` bar when there is no value) and the state's word always written, and the state as a tone.                                                                                   |
| `link`     | The label underlined and the destination in `<>` after it, always both (`attachment:`, `node:`, `view:` for those targets). An OSC 8 link only for a URL the protocol's check passes and a terminal that opens links.                                         |
| `image`    | `▨ [image: alt]` and a dim line naming the attachment. Never fetched.                                                                                                                                                                                         |
| `log`      | A title and the last lines (see the bounds), one row each, cut with `…`, a tone's mark in front. A log bound to a `source` draws the lines the screen follows for it (see "A log bound to a source"), or `(live log: node)` when it is given none.            |
| `button`   | `[ Label ]`, with the style's mark (`▸` primary, `·` subtle, `✗` danger). Inert.                                                                                                                                                                              |
| `form`     | Title, description, each field as labelled rows (text, number, toggle, select, multiselect), then the submit and cancel buttons. Inert.                                                                                                                       |
| `choice`   | The prompt, then one row per option: `( )` for one pick, `[ ]` for several, the tone's mark, the label and ` — description`. Inert.                                                                                                                           |
| `confirm`  | The tone's mark (`⚠` or `✗`) and a bold title, the message, the child it gates set in, then the confirm button (danger style for a danger) and the cancel button. Inert: the child's action is out of reach, which a gate asks of a UI that cannot honour it. |

### A log bound to a source

A bound `log` carries no lines: the screen follows the node it names and hands the lines in
(`LiveLinesProvider`, `drawViews({ live })`: a reader of `LiveParams` and the most rows a log may
draw), and the log reads them for the owner of its view (`ViewOwnerContext`, set by the frame), so
it can never read another owner's. Outside a frame, or with no provider, it is drawn as before, as
`(live log: node)`. The lines are the newest up to the log's `tail` and the rows it has (the footer
gives a log the rows left under its own header, and a block written to the scrollback at most 190),
`▸ N earlier lines` above them when some are left out, and a dim row under them that says where the
source stands in plain words. The marker counts only the lines the rows hide inside the `tail`
window the runtime keeps: a line that left the window (a log of 1,000 lines with `tail` 200) is not
counted, and the footer's height can hide more than a written block's. The rows are one budget for
each log: a view with other components above its log, or with two bound logs, gives each log the
same budget, so the footer (which keeps the first rows of what it draws) can cut the newest lines
of a log that comes after another.

| Source          | Drawn                                                 |
| --------------- | ----------------------------------------------------- |
| not followed    | `(live log: node)`                                    |
| cannot follow   | `(live log: node, not available: too many live logs)` |
| live, no lines  | `(waiting for output)`                                |
| ended, no lines | `(no output)`                                         |
| failed          | the lines it gave, then `(source failed)`             |
| live or ended   | the lines, and no row of their own                    |

A log of entries says `not available: too many live logs, or entries it does not own`, as an
extension's view may follow only the entry types of its own. A node with no output of its own (an
agent) is not followed for output, and its log says `(no output)`.

The screen that follows holds the view of a source that is live: a bound view is not idle while its
source is read, and at most 16 sources are read at once, so a source that never ends keeps its view
and a slot for the life of the chat. Sixteen such views use every slot and the logs after them say
`not available: too many live logs`, also in a block written for them later (the plain chat prints
the same reason under the block), where the output they would have shown was not read. There is no
age limit: a command that is silent but alive stays held ([chat](chat.md), "Extension views").

Every line is untrusted output. It goes through the protocol's `sgrToRuns` in the log's `ansi`
mode (`strip` when absent), is read as plain words, and then through `cutLine` like any text of a
view. **`ansi: 'sgr'` draws no style in the terminal in this version**: the tones are parsed and
dropped, so a log in `sgr` mode looks the same as one in `strip` mode. An escape sequence,
a link, a bidi or a zero-width character never reaches the terminal, a line is one row cut with
`…`, and only the lines drawn are parsed. `bound-log.component.test.tsx` draws each state and
hostile lines (escapes, a 5 MB line, 20,000 lines) at 20 to 120 columns with colour on and off.

### Tables

A table is a grid at every width when it fits. When the columns do not fit the surface it gives up
columns by priority: the highest priority number first, the rightmost among equals, never priority

1. On `narrow` the runtime has already taken priority 3 out. A column is squeezed to 8 cells
   (`TABLE_MIN_COLUMN_CELLS`) before it is given up, and the grid says `+N columns hidden`. Where even
   the priority 1 columns do not fit, the table is drawn as records: one block per row, a label and
   value for each column (the spec's "row detail"). It never scrolls and no row is wider than the
   surface. The widest column is narrowed first, and the header carries a `▲`/`▼` sort mark (a note
   `sorted by label ▲` in the record layout).

At 60 columns (`medium`) every column that fits is drawn, and a `kv` has its label column; at 120
(`wide`) the label column and gaps are wider. At 59 and below (`narrow`) priority 3 columns are
gone, a `kv` stacks, and a table that still does not fit becomes records.

## The bounds

What a hostile or large view may cost. The first column is the protocol's limit, the others what
the terminal draws (constants in `views.constants.ts`).

| Component             | Protocol limit          | Drawn                                                                                |
| --------------------- | ----------------------- | ------------------------------------------------------------------------------------ |
| any text              | 4000 chars, 64 runs     | cut with `…` at 4000 characters and 64 runs, before any other work                   |
| table                 | 16 columns, 500 rows    | 16 columns; 20 rows as a grid, 10 as records; `… N more rows`, `rows 1-N of total`   |
| log                   | 500 lines, tail ≤ 10000 | the last 20 lines (fewer if `tail` is), `▸ N earlier lines` above, one row per line  |
| code                  | 48000 chars             | 48000 characters read, 40 rows, `… N more lines not shown`                           |
| list                  | 200 items               | 200 items, `… N more items`; markers stop past 4 nesting levels                      |
| kv                    | 64 items                | 64 items, `… N more items`                                                           |
| choice, select        | 12 options              | 12 options, `… N more options`                                                       |
| form                  | 32 fields               | 32 fields                                                                            |
| section, list nesting | depth 8                 | indentation stops after 4 levels (`MAX_INDENT_LEVELS`): deeper content is drawn flat |
| frame title           | none below 4000         | about 2 rows, cut with `…`                                                           |

### Height

A text, stack, list, section or `kv` has no row cap: the views are drawn at their natural height,
and the only bound on how tall one is comes from the protocol's size bound for a view
(`MAX_VIEW_BYTES`, 49,152 bytes of JSON). Measured at 20 columns (18 for the body) by drawing a
stack of the most 4,000-character texts that fit the bound, through the real frame and Ink's
`renderToString` (a throwaway test run once, not kept): texts of `x` give 2,688 rows in 12 texts
(61 to 165 ms), and texts of nothing but line breaks give 24,012 rows in 6 texts (257 ms), which is
the worst case found, as a line break costs one byte and a row. A drawn row is bounded in width
and in cost, but the rows are not bounded in number. Where a height cap belongs is the placement
of views on a surface, which is not part of the catalogue: it knows the screen, and may clip,
scroll or collapse a view; a cap in a component would cut a view the surface could have placed
whole. The chat's is in the frame's guarantees above.

What a section or a list item sets its content in is taken from the width that content measures:
the environment below `NestedLevel` has that many columns fewer (a section's `INDENT_CELLS`, a
list item's marker width, nothing past `MAX_INDENT_LEVELS`), so a table, `kv`, log, code row or
progress bar inside them is laid out for what is left of the screen. A `confirm` child, a stacked
`kv` value, the value column of a `kv` and a component in a table cell measure the same way.

Below 7 columns a framed row can be wider than the screen. The frame's own gutter is 2 cells
(Ink's border and its padding), so a body has `columns - 2` cells, and what is not cut to the
room it has (a `kv`, a progress, a component cell, a table's last cells) is not kept to it.
Measured at 1 to 10 columns, the widest body row (gutter included) against the screen:

| Component                                               | Wider than the screen at | Widest row then                                             |
| ------------------------------------------------------- | ------------------------ | ----------------------------------------------------------- |
| text (wrapped by Ink)                                   | 1 and 2 columns          | not wrapped: the whole line                                 |
| progress                                                | 1 and 2 columns          | 31 and 32 cells                                             |
| `kv` (stacked)                                          | 1 to 4 columns           | `columns` + 11; `columns` + 20 with a progress as its value |
| table, as a grid or as records, and its component cells | 1 to 6 columns           | `columns` + 1                                               |
| code, divider, log                                      | never                    | the screen                                                  |

From 7 columns up no row measured was wider than the screen for a view drawn at the top level or
inside one section or list. Deeper nesting is measured by `nested-width.component.test.tsx` from
20 columns (every depth, 0 to 20), and at 7, 10 and 15 columns for one level only: below 20 the
indent of nested sections and lists (an ordered list's marker is 3 cells a level) leaves a view too
few cells. A probe with six simple leaves (text, divider, progress, `kv`, code, a two-column
table) found rows wider than the screen at 7 and 8 columns from two levels of nesting, at 10 from
three levels of ordered lists or four of sections or unordered lists, at 12 from three levels of
ordered lists, and at 15 only from four levels of ordered lists (a table, 16 cells); none at 20.

A column holding a component (a progress bar, a link) is measured by a guess of 24 cells
(`TABLE_COMPONENT_CELLS`), as the runtime hands it drawn; a text cell is measured exactly.

## Interaction is inert

`button`, `form`, `choice` and `confirm` are drawn from their wire data only. They register no
input (`useInput`, `useFocus`, `useFocusManager`, `usePaste`, `useStdin` and `useApp` are not
imported: `harness/no-view-ink-input` refuses them in `views/`). `inert.test.ts` backs the rule
with a text search: it reads every `.ts` and `.tsx` file of `views/` outside `__tests__/` and
fails when one has any of the six names in its text (a comment or a string counts), fails when
its list differs from the rule's, and allows only `Box`, `Text`, `Static`, `Newline`, `Spacer`
and `renderToString` in a braced `import { … } from 'ink'` (it does not read a default or
namespace import: the rule refuses those). The views take no focus and send nothing. Nothing can be pressed, typed or confirmed until
terminal interaction exists.

## Plain text for `plain`

The `classic` screen (`SHEAVLY_TUI=classic`) draws the views as the Ink screen does, with the same
styled drawing, in a footer component of its own. The plain line chat (`SHEAVLY_PLAIN=1`) is not
React and has no styling. It uses the runtime's text renderer: `drawViewsAsText`
(`views/text-draw-views.helper.ts`) gives the views footer the rows of each view as the text form
the UI runtime makes (`viewTextOf`), under its attribution label (`⬡ owner — title`) and escaped
the way the Ink views' text is, with a blank row between views and every body row, the first too,
given two spaces (`VIEW_BODY_INDENT`) before the indent the text form gives it (a line after the
first of a text has two, a nested list more), so only the label is at column 0. The footer's own
placing decides when a view is final and the chat prints it then ([chat](chat.md), "Extension
views"). `textOfViews(runtime)`, `renderTextUi(runtime)` escaped by `plainTerminalText`, is the
same idea for a whole runtime; no screen calls it. `conformance-plain.test.ts` runs the
conformance kit through it. A log bound to a source shows the newest lines `drawViewsAsText` is
given as `live` (a reader and the most rows, as the Ink views are), read by the text UI through
`sgrToRuns`, and the name of its node without it; the live fixtures run through it with the lines
followed in a runtime other than the one it draws with.

## The conformance test

```bash
cd apps/terminal
npx vitest run --config ../../vitest.config.ts \
  src/views/__tests__/conformance-ink.test.tsx \
  src/views/__tests__/conformance-ink-leaks.test.tsx \
  src/views/__tests__/conformance-plain.test.ts
```

`conformance-ink.test.tsx` runs `runConformance({ name: 'terminal-ink', mount })` over every
fixture of the kit with no override, through `mountInkWith` and `terminalCatalogue`: a fixture
that feeds the runtime goes through the real provider, `Surface` and frame. It draws at 50 columns
for a `narrow` fixture, 80 for a `medium` one and 120 for a `wide` one, so the runtime's class and
Ink's layout agree. One fixture, `attribution/awkward-title-follows-the-owner`, is drawn at 200
columns: its label is 125 cells, which no row holds, and Ink would break it inside a word.

The same file runs `runLiveConformance` over the live fixtures (a log bound to a node's output or
an extension's entries). The mount follows the sources of a live fixture with `followBoundLogs`,
waits for them (`settled`) and draws once the lines are in, so nothing relies on a subscription
made while Ink renders. `conformance-ink-leaks.test.tsx` draws them too, with colour forced on, and
expects no control, bidi, zero-width or lookalike character and no colour a line asked for.

## Known gaps

- A column's `format` (bytes, percent, duration) is not applied; cells are drawn as written.
- A collapsible section is drawn open: nothing can fold it, as the terminal takes no input (#686).
- An image is drawn as its alt text and attachment id; the attachment is never fetched. Code in an
  attachment is named, not shown.
- A code `highlight` range is counted in the line numbers shown, from `startLine`; the spec does
  not say.
- A table cell holding a component is measured by a guess of 24 cells.
- A log line is cut to one row, never wrapped.
- Interactive components are inert (input is #686).
- A link's destination is shown as written: a lookalike or international host (`аpple.com` with a
  Cyrillic `а`, or its `xn--` form) and a name that imitates an owner are not detected; reserving
  names is tracked with the `harness` name (#720). Only the characters above, which draw nothing
  or draw as another character in the same cell, are made visible.
- The cap of two combining marks a base also cuts legitimate text that stacks three or more on
  one base. Measured: the Tibetan `ཧཱུྃ་བྷྲཱུྃ` is drawn as `ཧཱུ…་བྷྲ…` and a Thai `ก` with a vowel and
  two tone marks as `กิ่…`; the Hebrew, Devanagari, Arabic and Khmer samples tried (`שָׁלוֹם`,
  `हिन्दी`, `مُحَمَّد`, `ក្រុង`) were drawn whole. A URL with three marks in a row is not opened.
  This is accepted: one base with 3,000 marks is one cell wide and a screenful tall, and no cap
  that stops it can tell it from stacked text.
- Ink and the terminal UI library (pi-tui) measure some strings differently: a lone regional
  indicator (`🇺`) and a Devanagari conjunct (consonant, virama, consonant: `क्ष`). Ink wraps by
  its own measure, so a row can be wider than the layout expects by the library's. Measured in a
  20-column box: `'🇺 '.repeat(20)` and `'क्ष '.repeat(20)` each came out as two rows of 29 cells by
  the library's measure. `cutLine` measures with the library and is never wider than its columns;
  conjuncts are not escaped, as that would mangle ordinary Hindi.
- Text and stack views are as tall as their content (see Height).
- `SafeText` is a type and lint rules, not a proof: a cast through an alias of the type, a
  value typed `any`, or a raw string in the `<Text>` of a file on the list is review's.
- The name `harness` is not reserved for extensions (#720).
