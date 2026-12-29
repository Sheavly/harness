# Design

`@sheavly/ui-runtime` is the shared, framework-agnostic machine between the views a host writes
and what a UI draws (spec [§11](../../../docs/ui-framework.md#11-ui-sdk-and-runtime)): a UI
writes components only, so that every extension, present and future, works in it with no
per-extension code, and "works in any UI" is a test from the first runtime on.

## Layers

| Folder         | Responsibility                                                                                              | Depends on                                              |
| -------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `catalogue/`   | `Catalogue<Out>`, the renderer types, capabilities derived from the registered keys                         | protocol                                                |
| `resolve/`     | the fallback algorithm and the width class's structural rule                                                | `catalogue/`, protocol                                  |
| `render/`      | drawing a resolved tree with a catalogue                                                                    | `catalogue/`                                            |
| `runtime/`     | the `ViewFeed` port, the views store (the protocol's fold), placement, per-view notification                | `catalogue/`, `resolve/`, `action/`, `local/`, protocol |
| `action/`      | the `ActionPort`, the closed harness table, the index of a view's components, the dispatcher                | `local/`, `runtime/`, protocol, ui                      |
| `local/`       | what the user changed per component (dirty tracking), reconciled when the views change                      | `action/`, `runtime/`, protocol                         |
| `text/`        | the text UI: a `Catalogue<string>` (every renderer is `viewText`) and every surface as text                 | `catalogue/`, `render/`, `runtime/`, protocol           |
| `conformance/` | the types of the conformance kit: `Fixture`, `Mounted`, the interaction steps                               | `catalogue/`, `runtime/`, `action/`                     |
| `testing/`     | the fixtures (data), the runner (`runConformance`), the text UI's mount, and the fakes for a UI's own tests | all of the above                                        |

Dependencies are `@sheavly/protocol` and `@sheavly/ui` only. The runtime never depends on
`@sheavly/client` (a transport: only an app may), so what it consumes is a port an app wires, and
it imports no `react`, `react-dom`, `ink` or `node:` module in its source.

## Decisions

- **Reuse the protocol, never reimplement it.** The fallback is `resolveCore`, the text is
  `viewText`, the bounds are `validateView` and `isJsonWithinBounds`: the runtime adds the guard
  and the glue, so a rule changes in one place ([the catalogue and `resolve`](catalogue-and-resolve.md)).
- **A refusal is a value.** Untrusted input (a view from anywhere) is refused or shown as a marker,
  never thrown on: the bounds are checked before any recursive parse, because zod's recursive JSON
  schema overflows the stack on deep values on some Node builds.
- **The fold is the protocol's.** The store calls `applyViewEntry`; what it adds is the feed port,
  resync, ordering, per-view notification and the counted refusal of a hostile event
  ([the runtime](views-store.md)).
- **The conformance suite is data plus a runner.** A fixture is JSON (events or one tree, what must
  and must not be visible); `runConformance({ name, mount })` registers one test for each, so any
  UI runs the same fixtures with no overrides, and a UI that is not TypeScript reads
  `conformance-fixtures.json` ([the author's guide](ui-authors-guide.md)). The text UI is the
  reference adapter, and a meta-test breaks it on purpose to show the suite can fail.
- **The owner of a view is the only routing input.** An action reaches the extension that owns the
  held view, or the closed harness table for a harness view; a payload, a value or a forged body never
  picks either, and only fixed messages reach a screen ([actions](actions.md)).
- **No clock, no timers, no I/O.** Anything that needs time or scheduling is injected.

## What is enforced

- **Every catalogue component has a fixture.** `conformance-coverage.utils.test.ts` reads the keys
  of the protocol's `CATALOGUE` (no list here) and fails when one is in no fixture's `covers`, or
  when a `covers` names something that is not an entry or a rule. Its failing cases feed it a
  suite missing each entry in turn, a new entry and a typo, and assert the report names them. It
  does not check that a fixture's expectations really test what it says it covers: `covers` is
  self-declared, so the check proves each entry is claimed by a fixture, not that the fixture
  exercises it.
- **The source imports no `react`, `react-dom`, `ink`, `node:` module or `@sheavly/client`.**
  `frameworkAgnosticConfinement` (`packages/eslint-config`, spread into this package's
  `eslint.config.js`) refuses them in `src/`, with a RuleTester-style test of each refusal and a
  check that every source file resolves it. It also refuses `process.getBuiltinModule` however it
  is reached (`globalThis.process.…`, a computed key), `globalThis.require`, a dynamic import and
  any `require`. Only test files (`*.test.*`, `__tests__/`) and `*.fake.*` files are excepted, not
  every file in a folder named `testing`; and a source file may not import a fake or a `testing/`
  path (the fake itself may use Node or the test runner, its importer is held to the rule), so a
  fake is no way round it. `harness/imports` and the layout check already keep the client out of a
  package's dependencies. A dependency's own imports, and Node globals, are not checked, and
  `write-fixtures.mjs` is outside `src/`.
- **The conformance JSON is the generator's exact output.** A test compares the file's text with
  what `write-fixtures.mjs` writes (one shared serialization), key order and formatting included.
- **The harness action table is closed.** `harness-actions-closed.test.ts` holds the names of
  `HARNESS_ACTIONS`, the runtime's readers and the interaction fixtures to each other
  (`harnessActionProblems`: a name with no reader, no fixture or listed twice, and a fixture that
  sends a name outside the table), refuses a name outside the table at the type level and at runtime
  (a harness view naming it gets nothing sent, and the set of names a harness view can send is
  exactly the table's), and keeps an extension's view from reaching the table. Its failing cases
  feed the guard a table with an extra name, a table that lists one twice, a fixture set without one
  action and a fixture that sends a stranger. It does not check that a call maps to the right client
  call: that is the test of the app that wires the port.

## Deliberately not here

- Overrides (per-extension renderers). The harness's own items are presented by `presenters/`
  ([presenters](presenters.md)), which are pure functions over typed data and hold no state.
- A way for a catalogue renderer to reach `dispatch` and `local` through its `RenderContext`: a
  binding hands them to its components its own way, so the context stays what a non-interactive UI
  needs.
- An adapter from the `ActionPort` to the client: an app wires the port ([actions](actions.md)).
- The native path for an extended component other than `media`: the protocol reserves the names
  and has no schemas or degradation rules for them yet. So spec §9.3 rule 1 (an extended component
  a UI registered is kept by `resolve`) is implemented for `media` and no other ([media](media.md)).
- A native path for a component of an unknown type: the protocol keeps it as an opaque node and
  `resolve` degrades it (spec §9.3), counted as `unknownComponents`; nothing draws it as itself.
  Where only a core component fits (a table cell, a `kv` value, an action, a `confirm`'s child) the
  protocol still refuses the view, counted as `unknownComponentViews`.
- A timeout for a resync: the package has no timers; the app owns it and calls `runtime.resync()`.
