# A UI author's guide

How to build a UI on `@sheavly/ui-runtime` and prove it works: write components for the 16 core
types, wire the feed, run the conformance suite. Nothing here is per extension: whatever an
extension emits reaches your UI as something you draw (spec
[§0](../../../docs/ui-framework.md#0-the-one-requirement-everything-else-serves)).

## 1. Fill a catalogue

A catalogue is a record with a renderer for every core component. One that omits a core component
does not compile:

```ts
import { defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';

const catalogue = defineCatalogue<ReactNode>({
  stack: ({ children }) => <div>{children()}</div>,
  text: ({ component }) => <p>{runsOf(component.content)}</p>,
  button: ({ component, context }) => <Button label={component.label} />,
  // ...all 16: stack, section, divider, text, code, list, table, kv, progress, link, image,
  // log, button, form, choice, confirm
});
```

A renderer is called with the resolved component (typed for its type), `children()` (its children
already rendered, asked for only if you want them) and `context` (`widthClass`, and `render(c)` for
a component you draw yourself, such as a table cell or a `kv` value). You never see an unknown
component, a component you did not register, or an extended component whose renderer you do not
have: `resolve` replaced it first with its `fallback`, else its `alt`, else a muted marker, and
never shows what an unknown container held. What your UI announces is derived, never written:

```ts
capabilitiesOf({ catalogue, surfaces: ['status', 'panel'] }); // { components: [...], surfaces }
```

**You never parse markdown.** An extension (or the harness) writes prose as `ui.markdown(...)`, but
that is an authoring shape: the host expands it into core components (`section`, `text` runs,
`list`, `code`, `table`, `divider`, link runs) when the view is written, so the wire holds none
and your catalogue needs no markdown renderer, parser or sanitiser. Raw HTML in the source arrives
as literal text to draw as text, an image as a link run, and a link whose target was not `http`,
`https` or `mailto` as plain text (spec [§4.6](../../../docs/ui-framework.md)). A UI that
presents text of its own (a message) normalises it through `normaliseView` from `@sheavly/ui`, the
same function.

**Strings reach your renderers raw.** `resolve` replaces components, never text: an `alt`, a
fallback's content or a text run is the wire's string, an ESC or OSC sequence and a bidi override
included. A renderer MUST draw strings as text and never interpret escapes: a terminal UI strips or
escapes control characters (use the protocol's text helpers, as the text UI's `viewText` does), a
DOM UI sets text, never markup. The injection fixtures (`injection/escape-sequences-in-alt-text`
among them) fail a catalogue that prints them raw.

`components` lists the extended components your catalogue registers; `surfaces` is what your layout
draws besides the transcript. A view on a surface you lack is placed on one you have (a panel in
the transcript, a notification on the status line when it fits one, else in the transcript).

## 2. Wire the feed

The runtime never imports `@sheavly/client`. You give it a `ViewFeed` and it folds the views
channel itself:

```ts
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';

const runtime = createUiRuntime({
  feed: {
    subscribe: (listener) => watchViews(client, id, (event) => listener(event)), // returns the stop
    requestSnapshot: () => watchViews.resync(),
  },
  capabilities: capabilitiesOf({ catalogue, surfaces: ['status'] }),
  widthClass: 'medium', // narrow | medium | wide: map your own measure
});
```

**What your feed must do.** `subscribe` delivers a snapshot first and then every entry after its
cursor, in order. `requestSnapshot()` is answered by a snapshot followed by every entry after
**that** snapshot's cursor: the runtime drops the entries that arrive while it is `resyncing` and
are newer than the answering snapshot, so a feed that does not replay them loses them. A channel
that restarts its numbering must send an `opened` entry: an entry whose cursor is at or before the
held snapshot's is stale, counted (`staleEntries`) and never applied, so a feed that restarts its
cursors without `opened` freezes the views, and the only sign is `staleEntries` growing while
`state()` is `live`.

`listener` takes `{ type: 'snapshot', snapshot }` and `{ type: 'entry', entry }` as the client
received them: do not parse them, the runtime validates and counts what it refuses
(`runtime.diagnostics()`). Draw `runtime.views(surface)` (resolved, ordered by `placedAt`) and
re-read a view when `runtime.subscribeView({ ref, listener })` calls you: it is called for that
view's changes only; a listener that throws is counted and does not stop the others. When the
runtime asks for the snapshot again it is `resyncing` (`runtime.state()`, `subscribeState`) until
one arrives: the package has no timers, so if your feed can go silent, your own timer calls
`runtime.resync()`. After a few requests in a row that bring no applied entry, the runtime stops
asking (counted `resyncsWithheld`) until an entry applies, a snapshot arrives or you call
`resync()`. A `view_put` after `closed` is applied (the store holds a view again), an unsolicited
snapshot while `live` replaces every view, and an event whose handling throws is dropped and
counted (`errors`). The same function subscribed twice is two subscriptions.
`runtime.close()` stops the feed and drops every listener.
[The runtime and its views store](views-store.md) has the rest.

Draw each view inside a frame that names its owner (spec §8.3) and that the view cannot style: the
text UI writes `⬡ build`. `attributionOf(view)` (`attribution/attribution.utils`) gives what the
frame says, `{ ownerKind, owner, title?, label }`, where `label` is the one-line `⬡ owner — title`
and the title is already made free of control, escape, bidi-control and zero-width characters (one
line, bounded, absent when nothing is left) the way the text UI makes every untrusted string:
right-to-left letters can still reorder a label visually in a browser, so a web frame isolates it
(`dir="auto"` with `unicode-bidi: isolate`, or `<bdi>`). An extension named `harness` is labelled
`⬡ extension harness` so it never reads as the harness (reserving the name, #720, is the complete
fix). A UI never draws `view.title` itself, and never draws a view without its owner. `renderTree({ catalogue, root, widthClass })` draws a resolved root with
your catalogue; the frame around it is yours to draw (a `renderFixture` output is a view's tree
alone, so a `mount` frames each view of `runtime.views(surface)` itself, as `conformance-text.fake`
does through `renderTextUi`). The `attribution/*` fixtures fail a UI that does not show the owner of
every view of the transcript and of a panel, one that draws an extension named `harness` as the
harness, and one that puts a title that imitates a frame before the real owner.

## 3. Run the conformance suite

In your UI's own test file:

```ts
import { runConformance } from '@sheavly/ui-runtime/testing/conformance-run.fake';
import {
  fixtureRuntime,
  renderFixture,
} from '@sheavly/ui-runtime/testing/conformance-adapter.fake';

runConformance({
  name: 'my-ui',
  mount: (fixture) => {
    const runtime = fixtureRuntime({ fixture, catalogue });
    const outputs = renderFixture({ fixture, catalogue, runtime }); // one output per thing on screen

    return {
      visibleText: () => textOf(outputs), // what a user sees or hears, as text
      unmount: () => runtime.close(),
    };
  },
});
```

It registers one test for each fixture, named by the fixture (`core/table`, `patch/replace`,
`injection/javascript-link`, ...), that mounts it with your adapter and fails with what is wrong:
`missing: "Size"`, `must not be visible: "\u001b"`, `out of order: ...`. The suite runs with **no
overrides**: a per-extension renderer is never registered, so what passes is what every extension
gets. The text UI (`text/`) is the reference adapter and passes every fixture; a test holds it to
that, and a deliberately broken adapter (one that drops link URLs, one that ignores the width
class, one that draws a tree without resolving it) fails fixtures by name, so the suite can fail.

A fixture is data: a `name`, `covers` (the catalogue components and rules it exercises), the
capabilities the UI announces (core only and the transcript when absent), a width class, an
`input` (the events of a views channel fed to a runtime, or one wire tree through `resolve`) and
what is expected: `text` (must be visible), `absent` (must not be) and `order`. Whitespace is
collapsed on both sides; `order` finds each string after the one before it.

`covers` is self-declared: the coverage check proves that each catalogue entry is claimed by a
fixture, not that the fixture exercises it.

What the fixtures cover: every core component; every link target kind (the destination is
visible); every surface and what a UI without it draws; patches (replace, append to children, a
table's rows and a log's lines, remove), a stale revision, a skipped one that waits for the
snapshot, a removed view, placement by `placedAt` and snapshots; an unknown component with its
`fallback`, its `alt` or neither, a future must-honour container whose children stay hidden, the
reserved extended names, a known component with an unknown prop, and a feed whose snapshot, put
and patch hold a future component or a future must-honour container (`fallback/feed-*`); injection strings (escape and OSC
sequences, bidi and zero-width characters, `javascript:`, `data:` and `file:` links, a huge text, a
`__proto__` key); and the width classes.

### Live sources

A UI that draws a `log` bound to a node follows the source and runs a second suite:
`runLiveConformance({ name, mount })` (`conformance-live-run.fake`). Its fixtures (`liveFixtures()`)
have an `input` of `kind: 'live'`: the events of a views channel whose views bind logs, and the
`sources` the nodes give by id (a command's chunks as text or raw bytes, an extension node's
entries, a source that fails). The runtime of `fixtureRuntime` has a port that serves them; the
adapter follows what its views bind (`followBoundLogs(runtime)`: subscribes, `settled()` waits for
the sources to be read, `stop()` lets them go), returns that as the optional `settled` of what it
mounts, and draws the lines (`context.live`). The fixtures check: output shows under its title, a
character cut between two chunks is whole, no escape sequence or bidi character shows, only the
last `tail` lines show, a source that failed keeps what it gave, and an extension's view shows only
its own entries. They are not part of `conformanceFixtures()` or the JSON file yet: a UI opts in by
running them.

## 4. Actions and local state

A UI that lets a user act on a view gives the runtime a port and sends gestures through it
([actions and local state](actions.md) has the rest):

```ts
const runtime = createUiRuntime({
  feed,
  capabilities,
  actions: {
    extension: ({ extension, action, body, signal }) =>
      client.extension({ id, name: extension }).call(action, body, { signal }),
    harness: ({ call, signal }) => harnessCall({ client, id, call, signal }), // a switch over HarnessCall
  },
});
```

- **Write fields with `runtime.local()`, send with `runtime.actions()`.** A form's fields are
  `local().fill`ed as the user types and the form is `dispatch`ed on submit; a choice is `dispatch`ed
  with its `selected`; a table with `page` or `sortBy`; a `confirm` with `confirm`, after your own
  explicit gesture. A refusal comes back as a value (`confirm_required`, `invalid`, `pending`, ...)
  and the component's `state()` says why.
- **Draw `state()` and `read()`.** A component whose `state().status` is `pending` is disabled; one in
  `error` shows `error` and the fixed message of each field in `fieldErrors`, never the server's own
  text. What the user typed is `read().values`, whatever the view's default became meanwhile.
- **Never build an invocation or name an extension.** The runtime derives both: the extension is the
  owner the host stamped on the view, and a UI cannot pick another.

### Interaction fixtures

A UI that takes gestures runs a third suite: `runInteractionConformance({ name, mount })`
(`conformance-interaction-run.fake`). Its fixtures (`interactionFixtures()`) have an `input` of
`kind: 'interaction'`: the events of a views channel and the `steps` a user takes, each a gesture
(`click`, `fill`, `submit`, `choose`, `confirm`, `page`, `sort`), what the extension answers, and what
must follow: the exact call that reached the port (`sent`), why nothing did (`blocked`), the fixed
messages the component shows (`error`, `fieldErrors`). The mount returns two more methods besides
`visibleText`: `interact({ step, answer })` performs one gesture and reports what it came to, and
`sent()` lists every call that reached the UI's action port. A mount that draws through a runtime
builds both with `interactionsOf({ runtime, scripted })` (the text UI's does, as `conformance-text.fake`
shows); a UI with its own input wires them to its own events.

The fixtures check that a click sends the action's payload, a form sends what was typed and nothing
when a field breaks a constraint, a choice sends its selection, a confirm sends nothing until it is
confirmed, paging and sort send what [the actions doc](actions.md) records, a failure shows only the
fixed messages, a view that names an extension in its body is never held, and an extension's action
reaches the extension that owns the view whatever it is named or its payload says. They are not part
of `conformanceFixtures()` or the JSON file: a UI that takes gestures opts in by running them. Broken
adapters (one that reports no refusal, one that takes the extension from a payload, one that drops
values) fail them by name, so the suite can fail.

## 5. The fixtures as JSON

A UI that is not TypeScript runs the same fixtures from `conformance-fixtures.json`, in the
package root and in its published files. It is the array of fixtures above, written by `npm run
fixtures -w @sheavly/ui-runtime` from the same code, and a test holds the file's text equal to the
generator's output, key order and formatting included. Read each
fixture, feed `input.events` to your implementation of the fold (or resolve `input.root`), draw it,
and check `expect` against what a user sees. The package's `exports` map has no entry for it: the
layout check allows only whole file kinds, so read it by path.

## 6. The harness's own items: presenters

Tool calls, approvals, tasks and usage need no code of yours: the runtime's presenters
(`presenters/`, [presenters](presenters.md)) are pure functions that turn the typed items, approval
requests, nodes and usage into views owned by `harness`, with core components only. You put a
`PresentedView` where its `surface` says and draw it with your catalogue, as you draw an extension's:

```ts
const view = presentApproval(request); // { owner: { by: 'harness' }, key, surface: 'panel', title, root }
```

What you wire for them is the harness half of the action port, which you already have for a view
that sends a harness action: `answer-approval`, `cancel-node`, `message-node` and `stop`, a closed
table (`HARNESS_ACTIONS`, [actions](actions.md)) with each call's arguments checked exactly. An
approval view offers exactly the options the request offers and nothing a request's text says; a
`log` bound to a node's output is followed through the `SourcePort` like any bound log.

**A UI that is not built on this runtime must reimplement the presenters.** Implementing the
catalogue alone does not give a UI the built-ins: it follows [the presenters page](presenters.md),
including the markdown of a reply, the escape rule for what a model wrote and the rule that an
approval offers exactly its options, and may check itself against the stored fixtures
(`presentedFixtures()`).

## What is deliberately not here

- Presenters for what only an app knows: the runtime presents the harness's own items, approvals,
  nodes and usage ([presenters](presenters.md)), not an app's.
- A way for a catalogue renderer to reach `dispatch` and `local` through its `context`: a binding
  hands them to its components its own way.
- Input of its own: the text UI has no gestures, so its mount performs each one of an interaction
  fixture through the runtime. A UI with real input wires its own events to the same two methods.
- Overrides: a per-extension renderer for a view kind. They are optional, never required and never
  registered in a conformance run.
- The native path for an extended component other than `media`: the protocol reserves the names
  without schemas or a degradation rule, so every one of them is unknown to `resolve` today. To
  draw `media`, register a renderer for it (it announces `media`, and `resolve` then hands you the
  component itself, valid and with no children, at the root or in a stack, section or list; read
  it once against `mediaSchema`, draw its `alt` and `poster` and mount it with `runtime.media()`),
  and your fixtures run with `capabilities.components: ['media']` ([media](media.md)).
- A way to draw a component of a type this version does not know: the protocol keeps such a
  component in a view from a newer writer (as an opaque node: `type`, `id`, `alt`, `fallback`,
  `children`), the runtime holds the view, and `resolve` degrades the node (its `fallback`, else its
  `alt`, else a muted marker, never its children), so your catalogue is only ever called with core
  components. The runtime counts the nodes it degraded as `unknownComponents`; where only a core
  component fits (a table cell, a `kv` value, an action, a `confirm`'s child) the view is still
  refused, counted as `unknownComponentViews`.
- A clock: a notification's expiry is the host's `view_removed`; the runtime has no timer.
