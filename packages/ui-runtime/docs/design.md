# Design

`@sheavly/ui-runtime` is the shared, framework-agnostic machine between the views a host writes
and what a UI draws (spec [§11](../../../docs/ui-framework.md#11-ui-sdk-and-runtime)): a UI
writes components only, so that every extension, present and future, works in it with no
per-extension code, and "works in any UI" is a test from the first runtime on.

## Layers

| Folder       | Responsibility                                                                               | Depends on                                    |
| ------------ | -------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `catalogue/` | `Catalogue<Out>`, the renderer types, capabilities derived from the registered keys          | protocol                                      |
| `resolve/`   | the fallback algorithm and the width class's structural rule                                 | `catalogue/`, protocol                        |
| `render/`    | drawing a resolved tree with a catalogue                                                     | `catalogue/`                                  |
| `runtime/`   | the `ViewFeed` port, the views store (the protocol's fold), placement, per-view notification | `catalogue/`, `resolve/`, protocol            |
| `text/`      | the text UI: a `Catalogue<string>` (every renderer is `viewText`) and every surface as text  | `catalogue/`, `render/`, `runtime/`, protocol |
| `testing/`   | the fakes for a UI's own tests                                                               | all of the above                              |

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
- **No clock, no timers, no I/O.** Anything that needs time or scheduling is injected.

## Deliberately not here

- The conformance kit, which comes next, and overrides (per-extension renderers), actions and
  local state, live sources and presenters: later issues (#685, #687, #691). The runtime has no
  `dispatch`, `local` or `live`.
- The native path for an extended component: the protocol reserves the names and has no schemas
  or degradation rules for them yet. So spec §9.3 rule 1 (an extended component a UI registered is
  kept by `resolve`) is not implemented.
- A native path for a component of an unknown type: the protocol keeps it as an opaque node and
  `resolve` degrades it (spec §9.3), counted as `unknownComponents`; nothing draws it as itself.
  Where only a core component fits (a table cell, a `kv` value, an action, a `confirm`'s child) the
  protocol still refuses the view, counted as `unknownComponentViews`.
- A timeout for a resync: the package has no timers; the app owns it and calls `runtime.resync()`.
