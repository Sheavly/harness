# @sheavly/ui-runtime

The shared UI runtime: resolves views to what a UI draws, folds the views channel per surface, and the conformance kit every UI passes.

A UI writes components only. It fills a `Catalogue<Out>` with one renderer for each of the 16 core
components (one that omits a core component does not compile), and the runtime does the rest: an
unknown or unannounced component is replaced by what a core-only UI can draw before it reaches the
UI's code (spec [§9.3](../../docs/ui-framework.md#93-fallback-algorithm-normative-implemented-once-in-the-runtime)).
**Strings reach a renderer raw.** `resolve` replaces components, not text: an `alt` or a text run
arrives as the wire carried it, escape sequences and bidi overrides included, so a renderer MUST
draw strings as text and never interpret them (a terminal UI strips or escapes control characters
with the protocol's text helpers, as the text UI does). Spec §9.3 rule 1 (an extended component a UI
registered is kept) is not implemented: every extended component degrades today. A view holding a
component this version does not know is kept by the protocol (an opaque node) and degraded by
`resolve`, so it reaches the UI as what that component falls back to and the unknown type never
reaches a renderer (counted as `unknownComponents`: once for each node when a view is first held,
and after that only for nodes a later update adds).

The package depends on `@sheavly/protocol` and `@sheavly/ui`, never on `@sheavly/client` (a
transport, which only an app may depend on), and imports no `react`, `react-dom`, `ink` or
`node:` module.

```ts
import { defineCatalogue, capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { resolve } from '@sheavly/ui-runtime/resolve/resolve.utils';
import { renderTree } from '@sheavly/ui-runtime/render/render.utils';

const catalogue = defineCatalogue<string>({
  stack: ({ children }) => children().join('\n'),
  text: ({ component }) => (typeof component.content === 'string' ? component.content : '…'),
  // ...the other 14 core components: leaving one out is a compile error
});

capabilitiesOf({ catalogue }); // { components: [], surfaces: [] }: derived from the keys, never written

const root = resolve({ node: wireComponent, widthClass: 'narrow' }); // core components only
renderTree({ catalogue, root, widthClass: 'narrow' });
```

The runtime folds the views channel for a UI. An app wires the `ViewFeed` port from its client; the
runtime never imports the client:

```ts
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';

const runtime = createUiRuntime({
  feed, // { subscribe(listener): stop, requestSnapshot() }, wired from the client by the app
  capabilities: capabilitiesOf({ catalogue, surfaces: ['status'] }),
  widthClass: 'wide',
});

runtime.views('transcript'); // resolved views, ordered by placedAt, each with its header's anchor and ttl when it has them
runtime.subscribeView({ ref: { owner, key }, listener }); // only that view's changes
runtime.close();
```

| Module         | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `attribution/` | `attributionOf(view)`: what the attribution frame of a view says (spec §8.3), `{ ownerKind, owner, title?, label }` with `label` the one-line `⬡ owner — title`, the title free of control, bidi-control and zero-width characters (absent when nothing is left; right-to-left letters can still reorder a label visually in a browser, so a web frame isolates it) and an extension named `harness` labelled `⬡ extension harness` (reserving the name, #720, is the complete fix; this is defence in depth); the one definition the text UI and every binding's frame use; its type `Attribution` and the constants `ATTRIBUTION_MARK`, `TITLE_SEPARATOR`, `HARNESS_OWNER_NAME` and `EXTENSION_OWNER_PREFIX`                                                                                                                                                                                                                                                                                                                                                        |
| `catalogue/`   | `Catalogue<Out>` and its renderer types, `UiCapabilities`, `WidthClass`; `defineCatalogue` (frozen, checked) and `capabilitiesOf` (what a catalogue announces, derived from its keys)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `resolve/`     | `resolve`: a wire component to what a core-only UI draws (the fallback algorithm, then the width class's structural rule); never throws                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `render/`      | `renderTree`: draws a resolved tree with a catalogue, calling each renderer with its component, its rendered children and the context (with the optional `live` reader of the sources the view binds to)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `runtime/`     | `createUiRuntime({ feed, capabilities, widthClass? })`: the views store behind a `ViewFeed` port (folds the views channel with the protocol's `applyViewEntry`, resyncs on a refusal that says so: `state()` is `'live'` or `'resyncing'`, and the app owns any timeout, calling `resync()` when its own timer fires, as the package has no timers), the views per surface ordered by `placedAt`, resolved for the UI, notifications per view (a throwing listener is isolated and counted), `close()`; `ViewFeed`, `UiRuntime`, `ResolvedView`, `RuntimeDiagnostics`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `live/`        | Live data for a `log` bound to a node: the `SourcePort` an app wires from its client (async iterables of bytes or entries), `runtime.live()` (`subscribe`, `snapshot`, `isLive`, `hasLive`: the last `tail` lines of each followed source, shared by the views that ask for the same one, stopped when the last listener leaves), `boundLogsOf(root)` (the bound logs a view holds, which a UI follows while it draws them), the types `LiveParams`, `LiveSnapshot`, `LiveSources` and `LiveStatus`, and the bounds (`DEFAULT_LIVE_TAIL`, `MAX_LIVE_BUFFER_CHARS`, `MAX_LIVE_LINE_CHARS`, `MAX_LIVE_CHUNK_BYTES`, `MAX_LIVE_SOURCES`, `CHUNKS_PER_TURN`); the lines are raw, and only `sgrToRuns` may turn one into what is drawn                                                                                                                                                                                                                                                                                                                                     |
| `text/`        | The text UI, the reference adapter: `textCatalogue` (a `Catalogue<string>`: each core component is the protocol's `viewText`), `viewTextOf`, `surfaceText` and `renderTextUi` (every surface as text, each view in its attribution frame, from `attributionOf`; a bound log shows the lines the runtime holds for its source, through `sgrToRuns`, by `withLiveLogs`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `conformance/` | The types of the conformance kit: `Fixture` (a name, what it `covers`, the capabilities and width class, the `input`, what is `expect`ed), `FixtureInput` (a `feed`, a `tree` or a `live` one), `FixtureExpectation`, `Mounted` (what a UI's adapter returns) and `ConformanceResult`; `coverageProblems` and `catalogueCoverageProblems` (which `CATALOGUE` entries no fixture covers)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `testing/`     | Fakes for a UI's own tests. The conformance kit: `conformance-fixtures.fake` (`conformanceFixtures()`, including the `attribution/*` fixtures: the owner of every view is shown, also written to `conformance-fixtures.json` for a UI that is not TypeScript), `conformance-run.fake` (`runConformance({ name, mount })`, `conformanceResults`, `checkFixture`), `conformance-adapter.fake` (`fixtureRuntime`, `renderFixture`: what a UI's `mount` builds on) and `conformance-text.fake` (the text UI's mount). For a UI that follows the live sources its views bind: `conformance-live.fake` (`liveFixtures()`, the `live` input: views plus what their nodes give), `conformance-live-run.fake` (`runLiveConformance`, `liveConformanceResults`) and `conformance-live-port.fake` (`fixturePort`, `followBoundLogs`); `source-port.fake` (`fakeSourcePort`, `outputParams`) is a port a test drives. Also `recordingCatalogue`, `fakeViewFeed` and `replayFeed`, the entry builders `putEntry`, `patchEntry`, `removedEntry`, `snapshotEvent`, and `coreSamples` |

## Docs

- [Design](docs/design.md): the layers, the decisions, and what is deliberately not here.
- [The catalogue and `resolve`](docs/catalogue-and-resolve.md): what a UI implements, the fallback
  rules, the width class.
- [The runtime and its views store](docs/views-store.md): the `ViewFeed` port, the fold, resync,
  per-view notification, surfaces a UI does not draw.
- [Live sources](docs/live-sources.md): the `SourcePort`, what `runtime.live()` keeps, and the
  bounds on untrusted output.
- [A UI author's guide](docs/ui-authors-guide.md): the catalogue, the feed port, `runConformance`,
  the fixtures as JSON, and what is deliberately not here.
