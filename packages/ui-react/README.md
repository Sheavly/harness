# @sheavly/ui-react

The one React binding of the UI runtime: a provider, a surface and hooks, shared by every React-based UI (the Ink terminal, the web UI).

A React UI supplies drawing only. The binding holds a `UiRuntime` (from `@sheavly/ui-runtime`)
and a `Catalogue<ReactNode>` in a context, draws each surface's views through the catalogue, and
subscribes each view on its own, so a change to one view re-renders that view's components and no
other view's. It imports `react` (a peer dependency, `^19`) and never `react-dom`, `ink` or
`@sheavly/client`: host primitives (`<Box>`, `<div>`) belong to each app's own components.

**Every view is drawn inside a frame that names its owner** (spec §8.3: extension content must not
pass as the harness's). The frame is the UI's own look, so each UI supplies it once, as the
required `frame` of the provider; `Surface` and `ViewFrame` always draw a view inside it, and a
provider without one does not compile (and refuses to render, for JavaScript). The terminal
(#683) and the web UI (#689) must each supply a frame.

```tsx
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';

// A frame is called, not mounted: keep it a pure function of its arguments. `attribution.label` is
// `⬡ owner — title`, free of control, bidi-control and zero-width characters; right-to-left letters
// in a title can still reorder it visually, so a web frame isolates it (`<bdi>`, or `dir="auto"`
// with `unicode-bidi: isolate`). An extension named `harness` reads `⬡ extension harness`.
const frame: ViewFrameRender = ({ attribution, children }) => (
  <div className="view-frame">
    <header>
      <bdi>{attribution.label}</bdi>
    </header>
    {children}
  </div>
);

<UiRuntimeProvider runtime={runtime} catalogue={catalogue} frame={frame}>
  <Surface name="transcript" />
</UiRuntimeProvider>;
```

`runtime` is the app's `createUiRuntime(...)` (the app closes it) and `catalogue` a
`Catalogue<ReactNode>` with a renderer for every core component. An app that places views itself
reads them with `useViews('transcript')` and draws each with `<ViewFrame view={view} />`, never the
tree alone. A component of a view that throws takes down that view only: its frame stays around the
provider's optional `failed` node and `onViewError({ attribution })` is called once (no error text;
React still logs the caught error to the app's console, and an `onViewError` that throws is rethrown
afterwards, not into the surface). A `frame` that throws fails the surface: it is the app's own code.

The catalogue is built from React components with `defineReactCatalogue`. Each receives
`{ component, children, context }`: the typed wire component, its children already rendered, and
the runtime's render context. A map that omits a core component does not compile.

```tsx
import { defineReactCatalogue } from '@sheavly/ui-react/react-catalogue/react-catalogue.utils';

const catalogue = defineReactCatalogue({
  stack: ({ children }) => <div>{children}</div>,
  text: ({ component }) => (
    <span>{typeof component.content === 'string' ? component.content : '…'}</span>
  ),
  // ...the other 14 core components: leaving one out is a compile error
});
```

| Module             | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `provider/`        | `UiRuntimeProvider` (holds the runtime, the catalogue and the required `frame` for everything below it; optional `failed` and `onViewError`), `useUiRuntimeContext`, `UiRuntimeContextValue`, `UiRuntimeProviderProps`, `ViewFrameRender` and `ViewErrorReport`, `MissingUiRuntimeProviderError` (a hook or component used outside a provider, by name) and `MissingViewFrameError` (a provider with no frame)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `surface/`         | `Surface`: the views the runtime places on a surface, drawn through the catalogue, each in its own subscription and inside the frame; `ViewFrame` (one view of `useViews`, drawn in the frame, with a per-view error boundary); `SurfaceProps` and `ViewFrameProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `react-catalogue/` | `defineReactCatalogue`: a `Catalogue<ReactNode>` from one React component for each core component (an adapter over `defineCatalogue`, so every core component is required and the capabilities are derived from the keys), and its types `ReactCatalogueComponents`, `ReactCatalogueComponent` and `ReactCatalogueProps`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `testing/`         | Fakes for a UI's own tests, source only: `conformance-react.fake` (`mountReactWith({ catalogue, frame })`, `mountReact`: a `mount` for `runConformance` over `react-test-renderer`, no DOM), `minimal-react-catalogue.fake` (`minimalReactCatalogue`: all 16 components as plain components, containers composed from their children, drawing the same framed visible text as the text renderer for every fixture), `plain-frame.fake` (`plainFrame`: a frame that draws the label as text), `react-render.fake` (`mountElement`, `inAct`, `inActAsync` for a change that waits on a source, and `rendererTextOf`; any message React logs other than the renderer's deprecation notice fails the test), `session.fake` (`startSession`, with a `sources` port for live logs; the minimal catalogue draws a bound log through `useLive`, and `mountReactWith` waits for the sources of a live fixture), `spy-runtime.fake` and `counting-catalogue.fake` |
| `live/`            | `useLive({ source, tail? })`: the lines of the node a bound `log` follows, for the view it is drawn in (it follows while mounted and lets the source go when the last component leaves; the lines are raw, so a component draws them through `sgrToRuns`), `UseLiveParams`, `useViewOwner` and `ViewOwnerContext` (the owner of the view being drawn, which only `ViewFrame` sets) and `MissingViewOwnerError` (a hook used outside a frame, by name)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `view-ref/`        | `useViewRef(user)`: the `{ owner, key }` of the view the calling component is drawn in, which only `ViewFrame` sets (a component cannot name another view; the same object while owner and key are), `ViewRefContext` and `MissingViewRefError` (a hook used outside a frame, by name)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `action/`          | `useAction({ id })`: what a component's action is doing (`state`: `idle`, `pending` or `error` with the runtime's fixed messages) and `dispatch` and `confirm`, bound to the view the component is drawn in (the gesture adds only `selected`, `page` or `sortBy`, never a view or an id); it re-renders for that component only, aborts nothing on unmount, `UseActionParams`, `ActionGesture` and `ActionHandle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `local/`           | `useLocal({ id })`: what the user changed in a component (`local`: the runtime's `LocalSnapshot` of a form, choice, section or table, `none` for any other) and the writers `fill({ field, value })`, `select`, `setOpen`, `sortBy` and `reset`, bound to the view the component is drawn in and the same functions across renders; it re-renders for that component only, and nothing it holds is sent until `useAction` sends it, `UseLocalParams`, `LocalWriters` and `LocalHandle`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `views/`           | The hooks: `useViews(surface)` (the surface's views in order), `useView({ owner, key })` (one view, re-rendering for its own changes only) and `useWidthClass()` (fixed when the runtime is created, so it never re-renders)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

The `testing/` fakes import `react-test-renderer` and `vitest`: both are optional peer
dependencies, so an app that reuses the fakes installs them as dev dependencies; `react` is the
only required peer.

## Docs

- [Design](docs/design.md): the layers, why a view is its own subscription, why a frame is
  required, and what is deliberately not here.
- [Binding a UI](docs/binding-guide.md): how Ink and React DOM each supply components and the
  frame, who places views, the one React, and proving a catalogue with `runConformance`.
