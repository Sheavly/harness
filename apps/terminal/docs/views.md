# Views in the terminal

The terminal draws the 16 core components of the view catalogue (`@sheavly/protocol` `view/`) with
Ink, in `src/views/`. This page says how each is drawn, what is bounded, and what the frame
around every view does and does not guarantee. The drawing lives in `*.component.tsx` files, one
per component, and `terminalCatalogue` (`terminal-catalogue.utils.ts`) holds all 16: leaving one
out does not compile.

Nothing in the chat produces views yet: the screens call these modules from #684 on. What exists
today is the catalogue, the frame, the environment, a helper that builds the provider tree
(`terminalViews`), a helper that writes the same views as plain text (`textOfViews`), and tests.

## The pieces

| Piece                                    | What it is                                                                                                                                                                           |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `terminalCatalogue`                      | The `Catalogue<ReactNode>` of the 16 core components.                                                                                                                                |
| `terminalFrame`                          | The attribution frame given to `UiRuntimeProvider` (spec §8.3). Required by the provider; every view is drawn inside it.                                                             |
| `ViewEnvironment`                        | The screen's `columns`, palette and `NO_COLOR` for every view below it. The screen passes them again on a resize.                                                                    |
| `terminalViews({ runtime, columns, … })` | The tree an app draws views in: the environment, the provider with the catalogue and frame, and a `failed` node. The app owns the runtime.                                           |
| `textOfViews(runtime)`                   | The runtime's text UI (`renderTextUi`) escaped by `plainTerminalText`: every view under its attribution label, no styling. For the `classic` and `plain` modes, which are not React. |
| `testing/ink-mount.fake.ts`              | `mountInkWith`, the mount `runConformance` takes: Ink's `renderToString({ columns })` through the real provider and `Surface`.                                                       |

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
  compile there, but the type does not stop a component from using `<Text>` directly, or a cast
  to `SafeText` (`ViewLink`, `InlineRuns`, the frame header and the divider draw in a `<Text>` of
  their own, from text this module escaped).
- It does not tell two extensions apart that choose the same name, and the name `harness` is not
  reserved (#720): `⬡ extension harness` is the defence in depth.
- It does not bound the height of a view: each component bounds its own rows (table below), and a
  total cap belongs to where #684 places views.

## The escaping rule

Strings reach a renderer raw (the runtime replaces components, not text). Every string a view
draws goes through the primitives in `safe-lines.utils.ts` (`terminalLine`, `terminalBlock`, built
on `plainTerminalText`): control characters, escape sequences, bidi controls, zero-width characters
and lone surrogates are drawn as visible `\u…` codes and never sent. A string is cut to a
maximum first (`limitChars`, 4000 characters, 64 runs), so a hostile view costs what a drawn one
costs.

The result is typed. `SafeText` (`render/terminal-text.types.ts`) is a branded string, text whose
control characters are already visible codes. `plainTerminalText` (`render/terminal-text.utils.ts`)
is what makes it, and the only other maker is `trustedSafeText` in the same file, for text whose
every part is already safe or styling the terminal wrote (today: a highlighted code row, in
`codeRows`). `terminalBlock`, `terminalLine`, `terminalRows` and `cutLine` return `SafeText`, and
`ViewText`, `ViewRow` and `ViewPaintedRow` accept nothing else, so a raw string, and a template
string built from `SafeText` parts (which is a `string` again), is a compile error there: a
component escapes the finished text once, with `terminalBlock`. Props from the wire stay `string`
(wire data is untrusted) and become `SafeText` only by escaping. `safe-text.types.test.ts` checks
the refusal. A type cannot stop `'x' as SafeText`; the cast belongs in the producer file only.

The only escapes the catalogue writes are its own: SGR styling (never under `NO_COLOR`) and
OSC 8 links. `conformance-ink-leaks.test.tsx` draws the injection fixtures with colour forced on,
removes those two shapes from the raw frame and expects no control, bidi or zero-width character
left.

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
| `log`      | A title and the last lines (see the bounds), one row each, cut with `…`, a tone's mark in front. A log bound to a `source` shows `(live log: node)`.                                                                                                          |
| `button`   | `[ Label ]`, with the style's mark (`▸` primary, `·` subtle, `✗` danger). Inert.                                                                                                                                                                              |
| `form`     | Title, description, each field as labelled rows (text, number, toggle, select, multiselect), then the submit and cancel buttons. Inert.                                                                                                                       |
| `choice`   | The prompt, then one row per option: `( )` for one pick, `[ ]` for several, the tone's mark, the label and ` — description`. Inert.                                                                                                                           |
| `confirm`  | The tone's mark (`⚠` or `✗`) and a bold title, the message, the child it gates set in, then the confirm button (danger style for a danger) and the cancel button. Inert: the child's action is out of reach, which a gate asks of a UI that cannot honour it. |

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

A column holding a component (a progress bar, a link) is measured by a guess of 24 cells
(`TABLE_COMPONENT_CELLS`), as the runtime hands it drawn; a text cell is measured exactly.

## Interaction is inert

`button`, `form`, `choice` and `confirm` are drawn from their wire data only. They register no
input (`useInput`, `useFocus` and `usePaste` are not used: `inert.test.ts` checks it), take no
focus and send nothing. Nothing can be pressed, typed or confirmed: input is #686.

## Plain text for `classic` and `plain`

The `classic` (`SHEAVLY_TUI=classic`) and `plain` (`SHEAVLY_PLAIN=1`) modes are not React. They use
the runtime's text renderer: `textOfViews(runtime)` is `renderTextUi(runtime)` escaped by
`plainTerminalText`, each view under its attribution label (`⬡ owner — title`), with no styling, the
status as one line. Nothing calls it yet; #684 wires it into the screens, as it wires the Ink
tree. `conformance-plain.test.ts` runs the conformance kit through it.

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
- `SafeText` is a type: it cannot stop a cast, or a component that uses Ink's `<Text>` with a raw
  string of its own.
- The name `harness` is not reserved for extensions (#720).
