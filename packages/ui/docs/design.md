# Design

`@sheavly/ui` is the author side of the view framework (spec
[§10](../../../docs/ui-framework.md#10-author-sdk)): what an extension author writes and tests
a view with, and the one function the host turns what was written into what the wire carries
with. The wire contract itself (the 16 core components, `validateView`, `viewText`, `sgrToRuns`,
the catalogue) is `@sheavly/protocol`'s; this package only builds toward it and checks against it.

## Layers

| Folder        | Responsibility                                                                                 | Depends on                       |
| ------------- | ---------------------------------------------------------------------------------------------- | -------------------------------- |
| `authoring/`  | the authoring shapes: the wire components plus raw `log` lines                                 | protocol                         |
| `builders/`   | `ui.*`, pure functions over the authoring shapes                                               | `authoring/`, `form/`            |
| `form/`       | `formFromZod`: a restricted zod subset to form fields, refused by key                          | `builders/` (the `form` builder) |
| `invocation/` | `invocationOf`, the strict `request` schema of an action                                       | protocol                         |
| `normalise/`  | the host's pipeline, authored to wire, as an ordered list of rules                             | `authoring/`, protocol           |
| `simulation/` | the types and errors of the author's test helpers                                              | `invocation/`                    |
| `testing/`    | the fakes: `validateView`, `renderText`, `simulate`, the golden fixtures, the outside consumer | all of the above                 |

The dependencies are the package's own `dependencies`: `@sheavly/protocol` and `zod`. There is no
React, no I/O and no state: a view is a value.

## Decisions

- **Authoring shapes are the `z.input` of the wire schemas.** The wire brands an id; an author
  writes a plain string. The only authoring-only difference today is the raw `log` line
  (`{ text, tone?, at? }`, with `ansi` on the log) and the `markdown` component (`{ source }`, at
  most 20,000 characters). `diff` (#697) joins the `AuthoredComponent` union later, with its rule
  in the list; nothing is stubbed for it now.
- **A parser is a dependency of this package, never of a UI.** The markdown parser
  (`mdast-util-from-markdown` and the `micromark` GFM extensions) is pinned, MIT, and only builds a
  tree: this package turns the tree into core components and renders no HTML.
- **One pipeline, shared.** The host, the author's helpers and the reference presenters call the
  same `normaliseView`; it validates before it expands and re-checks after ([normalisation](normalisation.md)).
- **A refusal is a value.** `normaliseView` and `validateView` return issues (`{ path, code }`,
  never a value) for untrusted input, as the views channel's fold does. The test helpers that exist
  to assert (`renderText`, `simulate`) throw typed errors that carry the issues or the code.
- **Builders write what the author wrote.** No default is filled, nothing is derived except what
  the spec lists; the validation is the host's, in one place ([builders](builders.md)).
- **Positional calls where the author writes them, a params object elsewhere.** The `ui.*` methods
  take the arguments the spec shows (`ui.stack(a, b)`, `ui.table.fromRows(rows, columns)`,
  `ui.form.fromZod(schema, options)`); every other function takes one params object, the repo's
  rule (`simulate({ root, key })`, `invocationOf({ payload, values })`).
- **Public API is whole file kinds**: `types`, `utils`, `validator`, `constants`, `errors` and
  `testing/*`, so every `*.utils.ts` file of a module is importable; the README table lists the
  modules an author uses.

## Deliberately not here

- JSX (`@sheavly/ui/jsx-runtime`, #693): a thin layer over the builders, with its own exports
  exception in the eslint config.
- The `diff` (#697) authoring shape and its rule; the extended components and their builders (`ui.chart.fromSeries`, `ui.diff.between`).
- The host wiring (#679): `context.ui`, the manifest checks (declared actions, view kinds,
  surfaces, `danger` only inside a `confirm`), the fold check, `ExtensionUiError`. `validateView`
  here becomes the middle of that pipeline there.
- The runtime and any UI (`ui-runtime`, `ui-react`).

## Extending it

A new authoring shape: add it to `AuthoredComponent`, write its rule (`normalise/`) and add the
rule to `normalisationRules()`, add its fixtures to `testing/normalise-fixtures.fake.ts`, update
the changelog entry in the protocol when a schema changed, and re-record the golden file
([normalisation](normalisation.md), which says what the golden test does and does not enforce).
A new builder follows its schema in `builders/`, with a test that its output deep-equals the
hand-written tree and passes the protocol's `validateView`.
