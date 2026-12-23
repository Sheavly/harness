# @sheavly/ui

Author-side UI toolkit: typed view builders, the host's normalisation pipeline and test helpers for the view catalogue.

An extension author writes a view as plain JSON with the builders `ui.*`; the host turns what was
written into what the wire carries with `normaliseView` (so no UI parses anything); and the author
tests a view without a UI with `validateView`, `renderText` and `simulate`. The package depends on
`@sheavly/protocol` (the wire shapes it builds and checks against) and `zod`, nothing else: no
React, no I/O, no state. Why it is a package of its own: [the UI framework spec](../../docs/ui-framework.md#101-packages-decide-by-the-layering-rules).

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';
import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import { renderText } from '@sheavly/ui/testing/views.fake';
import { simulate } from '@sheavly/ui/testing/simulate.fake';

const view = ui.stack(
  ui.section(
    { title: 'Tests' },
    ui.progress({ id: 'bar', value: { done: 5, total: 10 }, state: 'running' }),
  ),
  ui.log({ lines: [{ text: '\u001b[31m1 failed\u001b[0m' }], ansi: 'sgr' }), // raw line: escapes allowed
  failed > 0 && ui.button({ id: 'rerun', label: 'Rerun failed', action: 'rerun-failed' }),
);

normaliseView(view); // { ok: true, view } (the wire tree) or { ok: false, issues: [{ path, code }] }
renderText(view); // the canonical text of the normalised view
simulate({ root: view, key: 'run' }).click('rerun'); // { view: 'run', component: 'rerun' }
```

| Module        | What it holds                                                                                                                                                                                                                                                                                       |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `authoring/`  | The authoring shapes: `AuthoredComponent` (the wire components, `AuthoredMedia` included, with raw `log` lines), `AuthoredLogLine`, and `authoredLogLineSchema`                                                                                                                                     |
| `builders/`   | `ui`: one builder for each of the 16 core components and `ui.media` (extended, opt-in), `ui.table.fromRows` and `ui.form.fromZod`; the props types (`ButtonProps`, `Child`, `ActionInput`, ...). The files are named by what they build (`layout`, `content`, `interaction`, `table`)               |
| `form/`       | `formFromZod` (behind `ui.form.fromZod`), its options (`FormFromZodOptions`, `FormFieldOptions`) and `FormFromZodError`, which names the key and the reason for a schema outside the subset                                                                                                         |
| `invocation/` | `invocationOf`: the `request` schema of an action, the protocol's `ActionInvocation` with the author's `payload` and `values` schemas, and `mediaInvocationOf`, the same for a media component's input batch; `ActionInvocation` (a choice's key in `values` is the protocol's `CHOICE_VALUES_KEY`) |
| `normalise/`  | `normaliseView` (authored to wire, or a refusal with issues), `copyAuthoredInput` (its first step on its own: the one plain copy, size and `__proto__` keys checked), `normaliseWithRules`, `normalisationRules` (the ordered rule list), the rule and result types, `MAX_AUTHORED_BYTES`           |
| `simulation/` | `Simulation` (what `simulate` returns), `SimulationError` and its codes, `InvalidViewError`                                                                                                                                                                                                         |
| `testing/`    | Fakes for authors' tests: `validateView` (normalise, then validate: NOT the protocol's `validateView`, which checks a wire root; alias one when importing both), `renderText`, `simulate`; `normaliseFixtures` (the golden set); `useOutsideConsumers` (what the outside-consumer test builds on)   |

## Docs

- [Design](docs/design.md): the layers, the decisions, and what is deliberately not here.
- [Builders](docs/builders.md): `ui.*`, what it drops, what it never fills, `fromRows`, `fromZod`, `invocationOf`.
- [Normalisation](docs/normalisation.md): the pipeline, its rules, the log rule, issues and their paths, the golden fixtures.
- [Testing](docs/testing.md): `validateView`, `renderText` and `simulate` for tests without a UI.
