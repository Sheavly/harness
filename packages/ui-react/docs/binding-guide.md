# Binding a UI: how Ink and React DOM each supply components

The terminal (Ink) and the web UI (React DOM) share this package, so the only per-UI code is each
component's drawing: what a `stack` or a `table` looks like with `<Box>`/`<Text>` or with
`<div>`/`<span>`. Everything else (folding the views channel, resolving each view for the UI,
telling which view changed) is `@sheavly/ui-runtime`, and everything that connects it to React is
here. The code below is an illustration of the shape each app takes: the terminal's real catalogue,
frame and tests are described in [apps/terminal/docs/views.md](../../../apps/terminal/docs/views.md),
and the web UI's components are #689.

## What an app writes

1. A **catalogue**: one React component for each of the 16 core components, built with
   `defineReactCatalogue`. Each receives `{ component, children, context }`: the typed wire
   component, its children already rendered, and the runtime's render context (the width class, and
   `context.render(component)` for a component it holds apart from its children).
2. A **runtime**: `createUiRuntime({ feed, capabilities, widthClass })`, with the `ViewFeed` wired
   from the app's client and `capabilities` from `capabilitiesOf({ catalogue })`. The app closes it.
3. A **frame**: `frame({ attribution, children })`, the UI's look for "this view belongs to
   `attribution.owner`", given once to the provider. It is **mandatory** (a provider without one
   does not compile): spec §8.3 says every extension view is drawn inside a frame it cannot remove
   or style, because extension text must not pass as the harness's (an extension can write
   `⬡ harness: approved` as a text node, and only the frame, drawn by the UI, tells whose it is). A
   catalogue entry cannot do this, since it receives a component and not the view. Draw
   `attribution.label` (`⬡ owner — title`) or its parts (`ownerKind`, `owner`, `title`): the title
   is already one line free of control, escape, bidi-control and zero-width characters (and absent
   when nothing of it is left), but right-to-left _letters_ in a title can still reorder the label
   visually in a browser, so a web frame isolates it (`dir="auto"` with `unicode-bidi: isolate`, or
   `<bdi>`). An extension named `harness` is labelled `⬡ extension harness`, so it never reads as
   the harness's own `⬡ harness`; `ownerKind` lets a frame style the harness apart (reserving the
   name, #720, is the complete fix; this is defence in depth). The frame is the UI's own trusted
   code, called while the view renders: if it throws, the surface fails like any app component
   (there is no second boundary). The terminal (`terminalFrame`) and the web UI (#689) must each supply one.
4. A **tree**: `UiRuntimeProvider` around `Surface`s (or components that draw `useViews` through
   `ViewFrame`).

Strings reach a component **raw**: the runtime replaces components, not text, so a component draws
a string as text and never interprets it (the terminal strips or escapes control characters, as the
text UI does; React DOM draws it as a text child, never as HTML).

## React DOM (the web UI)

```tsx
import { createRoot } from 'react-dom/client';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import { defineReactCatalogue } from '@sheavly/ui-react/react-catalogue/react-catalogue.utils';
import { UiRuntimeProvider } from '@sheavly/ui-react/provider/provider.helper';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import { Surface } from '@sheavly/ui-react/surface/surface.helper';

// Called while the view renders, not mounted as its own component: keep it a pure function of its
// arguments (a hook inside it would belong to the surrounding view component, so do not rely on one).
const frame: ViewFrameRender = ({ attribution, children }) => (
  <section className="view-frame">
    <header>
      <bdi dir="auto" style={{ unicodeBidi: 'isolate' }}>
        {attribution.label}
      </bdi>
    </header>
    {children}
  </section>
);

const catalogue = defineReactCatalogue({
  stack: ({ children }) => <div className="stack">{children}</div>,
  text: ({ component }) => <p>{textOf(component)}</p>, // inline runs → <strong>, <code>, <a>
  divider: () => <hr />,
  table: ({ component, context }) => <table>…</table>,
  // ...the other core components
});

const runtime = createUiRuntime({
  feed: viewFeedOf(client), // wired from the client in a few lines
  capabilities: capabilitiesOf({ catalogue, surfaces: ['panel', 'status'] }),
  widthClass: 'wide',
});

createRoot(element).render(
  <UiRuntimeProvider runtime={runtime} catalogue={catalogue} frame={frame}>
    <Surface name="transcript" />
    <Surface name="panel" />
  </UiRuntimeProvider>,
);
```

## Ink (the terminal)

```tsx
import { render, Box, Text } from 'ink';

const frame: ViewFrameRender = ({ attribution, children }) => (
  <Box flexDirection="column" borderStyle="round">
    <Text color="cyan">{attribution.label}</Text>
    {children}
  </Box>
);

const catalogue = defineReactCatalogue({
  stack: ({ children }) => <Box flexDirection="column">{children}</Box>,
  text: ({ component }) => <Text>{plainTerminalText(textOf(component))}</Text>,
  divider: ({ context }) => <Text>{'─'.repeat(context.widthClass === 'narrow' ? 20 : 60)}</Text>,
  // ...the other core components
});

render(
  <UiRuntimeProvider runtime={runtime} catalogue={catalogue} frame={frame}>
    <LiveFooter />
  </UiRuntimeProvider>,
);
```

This is the shape only. The terminal's real catalogue (`terminalCatalogue`, all 16 components), frame
(`terminalFrame`) and provider tree (`terminalViews`) are in `apps/terminal/src/views/`: its text
goes through `ViewText` and the escaping primitives built on `plainTerminalText`, and it takes the
columns from a `ViewEnvironment`, not only the width class. The terminal's `classic` and `plain`
modes are not React: they write the runtime's text renderer's output (`textOfViews`).

Both apps pass the same `runtime`, the same hooks and the same `Surface`. Ink is a React renderer
with its own reconciler, and context, `useSyncExternalStore` and memoisation behave as in React DOM,
which is all the binding uses.

### Placement is the app's, and the terminal's is #684's

`Surface` mounts every view of a surface, in order. The terminal's scrollback is append-only, so
where a view mounts (the bounded live footer while it changes, `<Static>` once it is settled, removed
or idle) is a policy that is the terminal's, written once for every view, in #684. A terminal that
places views itself uses `useViews('transcript')` and draws each with `ViewFrame`, which draws the
view through the catalogue inside the provider's frame:

```tsx
import { viewId } from '@sheavly/ui-runtime/runtime/runtime-placement.utils';
import { ViewFrame } from '@sheavly/ui-react/surface/view-frame.helper';

function LiveFooter() {
  const views = useViews('transcript');

  return views.map((view) => <ViewFrame key={viewId(view)} view={view} />);
}
```

The React key of a view is its owner and key together (`viewId`), never `view.key` alone: a key is
unique only within its owner, so `extension:a/main` and `extension:b/main` would collide. (The
protocol forbids `/` in keys and in extension names, so the pair cannot be ambiguous.) A view is
not drawn bare: `Surface` and `ViewFrame` both draw it in the frame (spec §8.3).

## Acting on a view: `actions`, `useAction` and `useLocal`

An interactive component (a button, a form, a choice, a `confirm`, a table that pages or sorts) draws
two things the runtime keeps and sends one: what its action is doing, what the user changed in it,
and the gesture that sends. It reads the first two and makes the third with two hooks, given the
component's id (`component.id`; a component without one is not interactive). Neither hook takes a
view: the frame says which one the component is drawn in, so a component can only act on its own.

```tsx
// The form entry of the catalogue; `id` is the component's id, which an interactive one has.
function FormView({ component, id }: { component: ViewComponentOf<'form'>; id: ComponentId }) {
  const { state, dispatch } = useAction({ id });
  const { local, fill } = useLocal({ id });

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void dispatch();
      }}
    >
      {component.fields.map((field) => (
        <input
          key={field.name}
          disabled={state.status === 'pending'}
          value={String(local.kind === 'form' ? (local.values[field.name] ?? '') : '')}
          onChange={(event) => fill({ field: field.name, value: event.target.value })}
        />
      ))}
      {state.error && <p role="alert">{state.error}</p>}
    </form>
  );
}
```

A catalogue entry is itself a function component, so it may call the hooks; the example is a
component of its own because the catalogue entry only has to pass it the component and its id
(`form: ({ component }) => component.id && <FormView component={component} id={component.id} />`).

- `state` is `{ status: 'idle' | 'pending' | 'error', error?, fieldErrors }`: draw the component
  disabled while `pending`, `error` as the form-level message and `fieldErrors[name]` next to the
  field. The messages are the runtime's fixed ones (`invalid input`, `action not available`, `action
failed`), never the server's text.
- `dispatch()` sends a button, a form or a choice, `dispatch({ page: 'next' })` a table's paging and
  `dispatch({ sortBy: key })` its sort, `confirm()` the confirming gesture of a `confirm`. Each
  resolves with `{ sent: true, outcome }` or `{ sent: false, reason }` and never rejects; a
  component held by a `confirm` is refused as `confirm_required` until its `confirm` is pressed.
- `local` is the runtime's snapshot (`form`, `choice`, `section`, `table`, or `none`), and the
  writers `fill`, `select`, `setOpen`, `sortBy` and `reset` change it. A field the user edited keeps
  its value when a put changes the form's default. Nothing a writer changes is sent until `dispatch`.

**The app wires the port.** The runtime sends through an `ActionPort` the app gives it, never the
client; without one every dispatch is refused as `no_port` and the component shows
`action not available`. It is a few lines from the client (the terminal and the web UI ship their own
adapters with their apps; this package and the runtime ship none, so they import no client code):

```ts
const runtime = createUiRuntime({
  feed: viewFeedOf(client),
  capabilities: capabilitiesOf({ catalogue }),
  actions: {
    extension: ({ extension, action, body, signal }) =>
      client.extension({ id, name: extension }).call(action, body, { signal }),
    harness: ({ call, signal }) => harnessCall({ client, id, call, signal }), // a switch over HarnessCall
  },
});
```

The port owns any deadline: unmounting a component aborts nothing, and only `runtime.close()` aborts
what is in flight. The runtime's [actions guide](../../ui-runtime/docs/actions.md) has the port's
contract, the fixed messages and the closed table of harness actions.

## Drawing media: `useMedia`

A catalogue that announces `media` draws it with `useMedia({ id })`. It mounts the component of the
frame's own view in an effect and disposes it on unmount (React's development double mount
leaves one stream open), so the frames stop with the component.

```tsx
media: ({ component }) => <MediaView id={component.id} alt={component.alt} />;

function MediaView({ id, alt }) {
  const { snapshot, capture, release, send } = useMedia({ id });
  const frame = snapshot.frame.frame; // shared and frozen: never write to frame.bytes

  return (
    <canvas
      aria-label={alt}
      tabIndex={0}
      onClick={(event) => capture({ via: 'click', trusted: event.nativeEvent.isTrusted })}
      onBlur={release}
      onKeyDown={(event) =>
        send({ input: toKeyInput(event), legacyCode: event.nativeEvent.keyCode })
      }
    />
  );
}
```

The component forwards what the user does and leaves the rules to the runtime: a key or text event
goes only while the user has captured the component (`capture` takes the gesture and `isTrusted`),
Escape releases the capture and is never sent in any spelling, a position outside the frame is
refused, and batching and the rate are the runtime's. While `snapshot.captured` the component shows
a capture indicator and stops its own shortcuts. Drawing a frame is the web UI's job: check the
media type against the allow-list and the first bytes, bound the decoded size, and never build a
`data:` URL from the bytes without that. The [runtime's media guide](../../ui-runtime/docs/media.md)
has the rules.

## When something throws

A catalogue component that throws is caught per view: the frame stays, `failed` is drawn, and
`onViewError({ attribution })` is told (no error text). React still logs the caught error, with its
message, to the app's console (in an Ink app that prints over the TUI), which is the app's to route.
An `onViewError` that throws does not take the surface down: its error is rethrown afterwards, to the
app's global error handler. Event handlers and effects are not caught by a boundary. A `frame` that
throws is the app's own bug and fails the surface; it is not guarded.

## One React

The binding imports only `react` and lists it as a **peer** dependency (`^19`); both apps are on
React 19 (`react ^19.3.1`, `ink ^8`), and one React major across the repository is a constraint: two
copies of React would give the binding's hooks a different dispatcher from the app's.

## Proving a catalogue

`@sheavly/ui-react/testing/*` holds what an app's tests reuse (source only, like the runtime's):

- `mountReactWith({ catalogue, frame })` is a `mount` for `runConformance` over
  `react-test-renderer`, with no DOM: the web UI's catalogue and frame pass it as they are, since
  the test renderer accepts any host element (`<div>`, `<span>`). Pass the app's own `frame`, so
  the suite checks that the owner of every view is shown (the `attribution/*` fixtures); without
  one it uses `plainFrame()`, which draws the label as text. An app on another renderer follows
  the same pattern with its own: the fixture's runtime from `fixtureRuntime`, the provider and
  every surface in `TEXT_SURFACE_ORDER`, the text the renderer produced. The terminal's is
  `mountInkWith` (`apps/terminal/src/views/testing/ink-mount.fake.ts`), over Ink's own
  `renderToString({ columns })`, which lays out at a width the test chooses.
- `minimalReactCatalogue()` is the proof the binding itself passes: every fixture, with the same
  visible text as the text renderer's **including each view's frame** (`conformance-react.test.ts`).
  Its containers are composed from the children the runtime rendered, so how children reach a
  component is exercised too.

```ts
import { runConformance } from '@sheavly/ui-runtime/testing/conformance-run.fake';
import { mountReactWith } from '@sheavly/ui-react/testing/conformance-react.fake';

runConformance({ name: 'web-ui', mount: mountReactWith({ catalogue, frame }) });
```

The interaction fixtures (a click, typing into a form, a choice, a confirm, paging, sorting, and
what reaches the port for each) are a second suite, `runInteractionConformance` from
`@sheavly/ui-runtime/testing/conformance-interaction-run.fake`. `mountReactWith` gives an interaction
fixture a scripted port and performs each step with the handles the hooks gave the catalogue's
components, so it fits a catalogue that registers them: the minimal one does, through
`withGestures` (`testing/gesture-handles.fake`), which an app's own components can wrap the same way.
Those components also draw `pending`, the fixed error and the fixed field messages, and the step's
`error` and `fieldErrors` are read back from the drawn text (`testing/drawn-state.fake`), so a
catalogue whose components take the hooks but draw no state fails the fixtures that expect a message.
Handles are registered under their view as well as their id; a step that names an id two views
share is refused. `strict: true` mounts in `StrictMode`, and `observe` hands the test the subscriptions React still
holds on the runtime, which are none once the mount is unmounted.

An app needs `react-test-renderer` and `vitest` as dev dependencies to reuse these fakes (both are
optional peer dependencies of this package; `react` is the only required one). The test renderer is
deprecated by React but is the one renderer that runs React 19 with no DOM; it logs a notice that
the fakes filter out. The fakes fail a test on any other message React logs while it renders
(a missing key, a warning from a component, an update outside `act`). Only `console.error` and
`console.warn` are guarded, only while `act` runs (a message logged later, from a timer, is missed),
and only the renderer's exact notice is filtered.
