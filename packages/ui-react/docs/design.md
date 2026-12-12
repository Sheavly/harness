# Design

How the binding works inside and why. Spec:
[§11.4](../../../docs/ui-framework.md#114-sheavlyui-react-one-binding-for-the-web-and-the-ink-terminal).

## What it is

A thin layer between `@sheavly/ui-runtime` (which folds the views channel, resolves each view for a
UI and tells who changed) and React. It owns three things: where the runtime and catalogue live
(a context), how a view's changes reach React (`useSyncExternalStore`), and how a surface becomes
elements (`renderTree` with the catalogue). It owns no state of its own: the runtime is the store.

- `provider/`: the context, the hook that reads it, the errors, and `UiRuntimeProvider`: the one
  place a runtime, a catalogue and a frame enter a React tree.
- `views/`: the hooks an app that places views itself calls.
- `surface/`: `Surface`, the default way to draw a surface, `ViewFrame`, which draws one view in
  the frame (what an app that places views itself draws), and the per-view error boundary.
- `view-ref/`, `action/`, `local/`: the hooks a catalogue component calls to act (`useViewRef`,
  `useAction`, `useLocal`), each a subscription to the runtime's own state for one component.

The components are function components in `*.helper.ts` files written with `createElement`, not
`*.component.tsx`: the layout check lets a package export only plain `.ts` kinds (a React view is
an app's), and the binding draws no host element, so it loses nothing without JSX.

## One subscription for each view

`Surface` reads the surface's list of views (`subscribeSurface`) and renders one view component for
each, keyed by the view's id. That component reads its own view with `useView` (`subscribeView` and
`runtime.view(ref)`), and is memoised on the id alone. So when the runtime changes view A:

- A's component re-renders and draws A's tree again through the catalogue: every component of A,
  nothing of B.
- The surface re-renders too, since its list holds a new view, but B's component has the same id
  and does not.

This relies on the runtime handing out **referentially stable** snapshots: `views(surface)` is the
same array until something on the surface changes, `view(ref)` the same object until that view
changes (the runtime caches the resolved view by its record). `useSyncExternalStore` compares
snapshots with `Object.is`, so an unstable one would re-render on every read.

## Decisions

- **The runtime is the app's.** The provider never creates, subscribes or closes it, so there is one
  owner and nothing for StrictMode (which mounts effects twice) to double up. The only subscriptions
  are the ones hooks make through `useSyncExternalStore`, which React drops on unmount.
- **The width class is fixed.** The runtime resolves for one width class for its life, with no
  notification for a change, so `useWidthClass()` reads it once. An app whose width changes creates
  another runtime and passes it to the provider.
- **A frame is required, drawn once per UI.** A view must be drawn with its owner shown (spec §8.3:
  an extension's text must not pass as the harness's), and a catalogue entry cannot do it: it
  receives a component, not the view, so it does not know the owner. So the provider takes a
  required `frame` (`({ attribution, children }) => ReactNode`, the UI's own look: an Ink `<Box>`,
  a `<div>`), and `Surface` and `ViewFrame` always draw a view inside it. Leaving it out is a type
  error, and a provider that gets none from JavaScript refuses to render
  (`MissingViewFrameError`). The attribution (`attributionOf` in `@sheavly/ui-runtime`: the owner,
  and the title made safe the way the text UI makes it) is computed once for every UI, so no UI
  re-implements the sanitising of an untrusted title. The frame is called while the view renders,
  not mounted as its own component, so a frame written inline does not remount the views; keep it
  a pure function of its arguments (a hook inside it would belong to the surrounding view component,
  so do not rely on one). It is the UI's own trusted code: a frame that throws fails the surface like
  any app component, and there is no second boundary around it. An extension named `harness` is
  labelled `⬡ extension harness` (`ownerKind` tells the owner kind apart); reserving the name (#720)
  is the complete fix and the label is defence in depth.
- **One failing view does not take the surface down.** Wire content is hostile by design (spec §12),
  so a catalogue component may throw on data it did not expect. Each view sits in an error
  boundary (a class, so a `*.service.ts`) inside its frame: the view is replaced by the provider's
  optional `failed` node (nothing by default) and the frame, so the attribution stays;
  `onViewError({ attribution })` is called once, with no error text and no wire value. A new
  revision of the view tries it again. An `onViewError` that throws is caught and rethrown in a
  microtask (a report to the app's global handler, not a crash of the surface). React still logs the
  caught render error to the app's console: that output is the app's. A closed runtime leaves the surface as it was: nothing
  changes and nothing throws.
- **A catalogue entry is a component that receives `{ component, children, context }`**, not
  spread props: it keeps the runtime's own renderer parameters (so docs and the text UI's
  catalogue read the same) and a wire prop can never collide with `children`. `defineReactCatalogue`
  wraps each entry in a runtime renderer that creates it with `createElement`, so React calls it as
  a component and it may use hooks; the children are passed as the element's children. It is a thin
  adapter over `defineCatalogue`: the rule that every core component is required, the own-property
  checks, the freeze and the derived capabilities stay in `@sheavly/ui-runtime`.
- **A hook outside a provider throws** a `MissingUiRuntimeProviderError` naming the hook, the first
  time it renders, never a blank screen.
- **Proof.** The binding passes the runtime's whole conformance kit, the fixtures that expect each
  owner to be shown included, through `minimalReactCatalogue` (leaves that draw their canonical
  text, containers composed from the children the runtime rendered) and the test renderer, and
  shows for each fixture the same visible text as the text renderer **with the attribution frame**
  (each view's `attributionOf` label, then its text), so a binding that leaves a view unframed
  fails. Not exercised by the fixtures: the components a table or a `kv` holds, which a component
  draws with `context.render`, not as children. How an app does the same for its catalogue is in
  the [binding guide](binding-guide.md).
- **`useLive` follows a bound log's source for the view it is drawn in.** A component of the
  catalogue that draws a `log` with a `source` calls `useLive({ source, tail? })`: it subscribes to
  `runtime.live()` while mounted (a `useSyncExternalStore` over the runtime's own snapshot, the same
  object until the source changes) and the last component to unmount lets the source go, which is
  also what StrictMode's double mount does and undoes. Whose view it is comes from a context that
  only `ViewFrame` sets, so a component cannot name another owner: the runtime lets an extension's
  view follow its own entry types only. The lines are raw text; a component draws one only through
  `sgrToRuns` (the minimal catalogue does it through the text UI's `withLiveLogs`). Used outside a
  frame it throws a `MissingViewOwnerError` naming the hook.
- **A component acts only on its own view.** `ViewFrame` also sets a `ViewRefContext` holding the
  view's owner (the one the host stamped) and key, and `useViewRef` reads it: a hook that acts for a
  view never takes a view from its caller, so no prop, no value in a view body and no argument can
  point a component at another view. The ref is kept as the same object while the owner and key are
  the same (state adjusted while rendering, as `useLive` does for its request), so a view put again
  does not give its components a new subscription dependency. Used outside a frame the hook throws a
  `MissingViewRefError` naming it. The context itself is exported from `view-ref.helper`, like
  `ViewOwnerContext` (the terminal reads that one), and the exports map makes every helper reachable,
  so a component of the app's own catalogue could wrap another in a provider of its own; wire views
  carry data, never components, so that is the app's trusted code and not an extension's.
- **`useAction` sends a component's action and says what it is doing.** `useAction({ id })` reads
  `runtime.actions().state` through `useSyncExternalStore` (the runtime hands out the same state
  object until it changes, so only a component whose action changed re-renders) and returns
  `{ state, dispatch, confirm }`. `dispatch` and `confirm` take only what a gesture adds (`selected`,
  `page`, `sortBy`) and name the view and the id themselves, the gesture spread first so that
  whatever JavaScript puts in it cannot replace them. Both resolve with what the runtime did and
  never reject; the messages in `state` are the runtime's fixed ones, never the server's text. The
  handle is the same object until the state changes. Unmounting aborts nothing: a request in flight
  finishes, its state stays with the runtime, and only closing the runtime aborts what is in flight.
- **`useLocal` holds what the user changed in a component.** `useLocal({ id })` returns the
  runtime's `LocalSnapshot` for the component (a form's values and the names of the fields the user
  edited, a choice's picks, a section's `open`, a table's sort, `none` for any other component) with
  the writers `fill`, `select`, `setOpen`, `sortBy` and `reset`, bound to the view the component is
  drawn in. The state is the runtime's, not React's: it outlives the component, and a field the user
  edited keeps its value when a put changes the form's default. The writers are the same functions
  for as long as the runtime, the view and the id are; they answer a refusal (`wrong_kind`,
  `unknown_field`, `invalid_value`, `pending`) as a value and never throw. Nothing a writer changes is
  sent: a form's values go out only when `dispatch` submits it.
- **Proof of the hooks.** `minimalReactCatalogue` registers the `useAction` and `useLocal` handles of
  its button, form, choice, confirm and table with a mount that asks for them (a context the mount
  provides, absent anywhere else), and `mountReactWith` performs each step of an interaction fixture
  with those handles inside `act`, under the view the frame gave each (two views may hold the same
  id; a step that names an id held by two views is refused rather than guessed). Those components
  also draw what their action is doing (`pending`, the fixed error, the fixed message of each field)
  into their own output, and the mount reads a step's `error` and `fieldErrors` back from that text,
  not from the hook's handle: the fixtures check that a component displays the messages, not only
  that the hook has them. The binding passes `runInteractionConformance`, in `StrictMode` too and
  with no subscription left after unmount. A catalogue that does not use the hooks, a form that drops
  what is typed, and components that take the hooks but draw no state fail the fixtures by name. How
  well a real component draws the messages (layout, colour) is not checked.
- **Not here yet:** `useAttachment` waits for the runtime's attachments.
- **No `react-dom`, `ink` or `@sheavly/client`**, and `react` is a peer dependency: the binding must
  run under any React renderer.
