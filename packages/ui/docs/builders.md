# Builders

`ui.*` writes a view as plain JSON, typed from the protocol's wire schemas (`z.input`, so a
literal `'rerun'` is a valid `id`). A builder is a pure function: no class, no hidden state, no
I/O, and its output survives `JSON.parse(JSON.stringify(x))` unchanged. What it returns is the
**authoring shape** of the component: the wire shape, except that a container's children and a
`log`'s lines may be written the authoring way (see [normalisation](normalisation.md)).

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';

ui.stack(
  ui.progress({ id: 'bar', value: { done, total }, label: 'tests', state }),
  failed > 0 && ui.button({ id: 'rerun', label: 'Rerun failed', action: 'rerun-failed' }),
);
```

There is one builder for each core component: `stack`, `section`, `divider`, `text`, `code`,
`list`, `table`, `kv`, `progress`, `link`, `image`, `log`, `button`, `form`, `choice`, `confirm`.
The extended components join the catalogue, the builders and the normaliser together, and `media`
is the first (below); `row`, `badge`, `metric` and the others are not built yet.

## `ui.media`

A live picture bound to a frame stream, which forwards input to one of the extension's actions
(spec §4.4, §7.5). An extension that uses it opts in with `ui.proposed: ["media"]` and declares the
stream in `ui.streams`; a UI that does not draw media shows the `alt` as a title, the `poster`
and the note "live view not available here", and the view's other controls keep working.

```ts
ui.media({
  id: 'page', // at most 56 characters: a degradation derives ids from it
  source: { kind: 'frames', stream: 'browser.page' },
  poster, // an attachment, refreshed at a low rate, is what a replay shows
  alt: `Live view of ${title}`, // required, 1 to 500 characters
  aspect: { w: 1280, h: 800 },
  input: { action: 'page-input', events: ['pointer', 'wheel', 'key', 'text'], maxRate: 30 },
});
```

`input.action` may be a name alone, like a button's. `mediaInvocationOf({ payload? })` is the
`request` schema of that action: the wire invocation with the batch as `input` (required, at most 64
events, positions from 0 to 1, never Escape), typed. `invocationOf` takes no `input`, so an action
that is not a media action never sees input events. The batch is hostile input like any other:
the extension applies its own policy to what the events do (see the extension's
[media guide](../../extension/docs/media.md)).

## What a builder does, and does not

- **Variadic children, falsy dropped.** `stack`, `list` and `section` take their children as
  arguments. `false`, `null`, `undefined`, `0` and `''` are dropped, so `cond && ui.x(...)` needs
  no filter. `0` and `''` are dropped on purpose: `count && ui.text(...)` writes `0` when there is
  none, and that is never a component. Every other value is kept, and the schema judges it.
- **Props first, where a container has any.** `ui.stack({ id: 's', gap: 'small' }, a, b)` and
  `ui.list({ ordered: true }, a, b)`: a first argument that is an object with no `type` is the
  props, since a component always has one. `ui.section({ title, level, ... }, a, b)` always has
  its props first (a section needs a title). A falsy first argument is a dropped child, never props.
- **An array is a child, not props.** `ui.stack([a, b])` (TypeScript refuses it) does not read the
  array as props: it stays a child and the wire refuses it at its own path (`root.children.0`,
  `invalid_type`). Builders never flatten.
- **An action given as a name.** `action: 'rerun-failed'` is `{ name: 'rerun-failed' }`, in a
  `button`, a `choice`, and a `form`'s `submit` and `cancel`. A whole `{ name, payload }` is kept.
  Nothing else is shortened.
- **No defaults filled.** A default (`level` 2 of a section, `gap`, a button's `style`) is the
  reader's, applied where the view is drawn or rendered to text; a builder writes only what the
  author wrote, so a builder's output equals the tree written by hand. The one default of
  authoring is the `ansi` mode of a raw log (`strip`), which `normaliseView` applies.
- **No validation.** A builder never throws on a value: `validateView` and `normaliseView`
  judge the result, once, with the host's own rules.

## Conveniences

- **`ui.table.fromRows(rows, columns, options?)`** builds a table from data rows. A column is a
  full column or a key alone (labelled by the key). Only the named columns become cells, from a
  row's own properties (so a record can be passed whole, and `constructor` is not read); a cell the
  row lacks or holds as `undefined` is left out. Row ids come from `options.rowId(row, index)`,
  else `r<index>`: a row needs an id and nothing else is derived. The other table props
  (`caption`, `sort`, `paging`, `empty`) are `options`.
- **`ui.form.fromZod(schema, options)`** builds a form from a zod object at author time. The
  subset: an object of **strings** (`min`, `max`, `length`, `nonempty`, `z.email()`, `z.url()`, an
  anchored regex), **numbers** (`min`, `max`, `int`, `multipleOf`), **booleans**, **enums** and
  **lists of an enum**, each with `.optional()` or `.default(...)`. They become `text`, `number`,
  `toggle`, `select` and `multiselect` fields, with the protocol's constraint language. A key that
  is neither optional nor defaulted is `required`. Anything else throws a `FormFromZodError` whose
  `path` is the key (`schema` for the object) and whose `reason` says why, never a value:
  unions, nested objects, other lists, transforms, refinements, `nullable`, exclusive bounds
  (`gt`, `lt`), formats other than email and url, flags on a regex, a regex that is not anchored
  (`^...$`, since a pattern matches the whole value), has no `max` of at most 2,000 characters, is
  outside the pattern grammar (`isUsablePattern`) or has no `patternMessage`, a `multipleOf` whose
  `min` is not a multiple of it (zod counts from 0, the catalogue's step from `min`), and a
  default of the wrong kind. The built form is checked with the protocol's `formSchema`, so a rule
  the converter does not know (more than 32 fields, a key that is not a field name) is refused the
  same way, naming the key. `options` carries what a schema cannot: the form's own props (`id`,
  `submit`, `title`, ...) and, in `options.fields[key]`, the `label` (the key when absent), `help`
  (the schema's `.describe()` when absent), `placeholder`, `multiline`, `patternMessage` and
  `optionLabels`. A key of `options.fields` the schema lacks is refused, so a typo is not silent.
  A regex with a top-level alternation (`^a|b$` is `^a` or `b$`) is refused, since dropping the
  anchors would change what it means: write `^(?:a|b)$`. Accepted without a word: `z.coerce.number()`
  (the UI sends a number; the coercion is lost) and `.brand()` (no runtime effect). Not supported
  as input: a schema whose getter throws (its own error propagates). Authored strings (`label`,
  `help`, `.describe()` text) go to the wire as written, ESC and bidi controls included, like every
  string of a view but a log's; `viewText` and each UI escape them on output.
  The UI validates what the schema validates, within the language's limits (the UI is never looser;
  a `z.url()` of another scheme is refused by the UI's stricter `http`/`https` format).
- **`invocationOf({ payload, values })`** is the `request` schema of an action: it validates
  exactly the protocol's `ActionInvocation` (strict, with its size caps, no `input`: that is
  `mediaInvocationOf`'s) and then parses `payload` and `values` with the author's schemas, so the handler's input
  is typed. A schema left out accepts what the protocol does. It takes one params object (the repo's
  rule for functions with more than one input), unlike the `ui.*` methods, whose call shape is the
  author's. The key a `choice`'s selection has in `values` is the protocol's `CHOICE_VALUES_KEY`
  (`selected`, a list of the chosen option values; see the view catalogue's docs).
  `simulate({ root, key })` and `invocationOf({ payload, values })` take one params object where
  the spec text writes positional arguments: the repo's rule for functions with more than one input.

## Not here

Builders for `diff` (#697) and the other extended components, `ui.chart.fromSeries` and
`ui.diff.between`, and JSX (#693, a thin layer over these builders).

`ui.markdown(source)` (or `ui.markdown({ id, alt, source })`) is authoring only: it is a builder
like the rest, but the value it makes is never on the wire. `normaliseView` turns it into core
components, so write prose in markdown and let the host expand it ([normalisation](normalisation.md#markdown-the-first-rule-spec-46)).
It takes one argument, the source or the props with it, like every builder that takes one.
