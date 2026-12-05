# @sheavly/ui

Author-side UI toolkit: typed view builders, the host's normalisation pipeline and test helpers for the view catalogue.

An extension author writes a view as plain JSON with the builders `ui.*`. The package depends on
`@sheavly/protocol` (the wire shapes it builds and checks against) and `zod`, nothing else: no
React, no I/O, no state. Why it is a package of its own: [the UI framework spec](../../docs/ui-framework.md#101-packages-decide-by-the-layering-rules).

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';

const view = ui.stack(
  ui.section(
    { title: 'Tests' },
    ui.progress({ id: 'bar', value: { done: 5, total: 10 }, state: 'running' }),
  ),
  ui.log({ lines: [{ text: '\u001b[31m1 failed\u001b[0m' }], ansi: 'sgr' }), // raw line: escapes allowed
  failed > 0 && ui.button({ id: 'rerun', label: 'Rerun failed', action: 'rerun-failed' }),
);
```

| Module        | What it holds                                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authoring/`  | The authoring shapes: `AuthoredComponent` (the wire components with raw `log` lines), `AuthoredLogLine`, and `authoredLogLineSchema`                                                                                                                |
| `builders/`   | `ui`: one builder for each of the 16 core components, `ui.table.fromRows` and `ui.form.fromZod`; the props types (`ButtonProps`, `Child`, `ActionInput`, ...). The files are named by what they build (`layout`, `content`, `interaction`, `table`) |
| `form/`       | `formFromZod` (behind `ui.form.fromZod`), its options (`FormFromZodOptions`, `FormFieldOptions`) and `FormFromZodError`, which names the key and the reason for a schema outside the subset                                                         |
| `invocation/` | `invocationOf`: the `request` schema of an action, the protocol's `ActionInvocation` with the author's `payload` and `values` schemas; `ActionInvocation` (a choice's key in `values` is the protocol's `CHOICE_VALUES_KEY`)                        |

## Docs

- [Design](docs/design.md): the layers, the decisions, and what is deliberately not here.
- [Builders](docs/builders.md): `ui.*`, what it drops, what it never fills, `fromRows`, `fromZod`, `invocationOf`.
