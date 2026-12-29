# Showing views: `context.ui`

An extension shows something to the user, and changes it as its work goes on, with `context.ui`
(spec §10.4, §10.5). It puts a **view**, a tree of the UI catalogue's components, on a surface
(`transcript`, `status`, `panel` or `notification`), and changes it by component id. The host holds
every call to the extension's manifest, as `emit` is held to `emits`, and writes only what passes,
under the extension's own name, on the conversation's views channel. A UI that draws views
subscribes to that channel; an extension never talks to a UI.

## Declare it

```json
"ui": {
  "views": ["tests.run"],
  "surfaces": ["transcript", "panel", "notification"],
  "streams": [],
  "proposed": []
},
"serves": { "actions": ["rerun-failed"] }
```

The fields are described in [the manifest](manifest.md#ui). Everything the extension shows must be
declared, and an action a view names must be one it serves (`serves.actions`).

## Put, change and close

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';

activate: ({ ui: context }) => ({
  tools: [
    defineTool({
      // …
      execute: async () => {
        const run = context.put({
          key: 'run',
          kind: 'tests.run',
          surface: 'panel',
          title: 'Tests',
          view: ui.stack(
            { id: 'root' },
            ui.progress({ id: 'bar', value: { done: 0, total: 10 }, state: 'running' }),
            ui.log({ id: 'out', lines: [] }),
          ),
        });

        run.replace(
          'bar',
          ui.progress({ id: 'bar', value: { done: 5, total: 10 }, state: 'running' }),
        );
        run.append('out', [{ text: '\u001b[31m1 failed\u001b[0m' }]);
        run.close();
      },
    }),
  ],
});
```

- `put({ key, surface, view, kind?, title?, ttl?, anchor? })` puts a view, or replaces this
  extension's view of the same `key` whole, and returns a `ViewHandle`. `view` is the **authoring
  shape** (what `@sheavly/ui`'s builders make: raw `log` lines, containers whose children are
  authoring shapes); the host normalises it. `title` is required on a `panel` and a
  `notification` (one line, at most 120 characters); `ttl` (1,000 to 60,000 ms) is for a
  `notification` only. A field of `put` that is not one of these is **refused** (`invalid_type`),
  so a misspelt field or an attempt to name an `owner` is loud: the issue's path is the field's
  name when that is a short plain identifier (at most 32 ASCII identifier characters), else
  `root`, and never the value. A field name is the author's own text, so the message can carry up
  to 32 characters the author chose, and only back to the caller that sent them.
- `anchor: { node }` draws the view with that node's card (a tool call's, say) in the transcript.
  It is **not checked for ownership**, on purpose: an extension may anchor a view to any node of
  the conversation, the harness's and other extensions' included, since it only says where the
  view is drawn and gives no access to the node's entries (a `node-entries` source is what is held
  to the extension's own nodes).
- `notify({ title, body?, tone?, ttl? })` puts a `notification` view that expires (the default is
  ten seconds); any other field is refused. It needs `notification` in `ui.surfaces`. A
  notification is a view like any other: **it counts against the owner's 32 live views** until its
  `ttl` runs out, so a loop of `notify` is refused with `budget-exceeded` once the cap is reached.
- The handle's `replace(id, component)` swaps one component for another (it may change type, and
  take a free id), `append(id, items)` adds components to a container, rows to a table or raw log
  lines to a log (at most 200 items; lines are read in `strip` mode: to keep colours, `replace` the
  log), `remove(id)` takes a component or a row out, `put(view)` replaces the whole view keeping its
  header and `close()` removes it. **A handle is the key, not an instance**: `close()` is
  idempotent (closing a view that is already gone, closed or expired, does nothing), and `put(view)`
  after `close()` puts the view again under the same key and header. `replace`, `append` and
  `remove` of a view that is gone are refused (`unknown_view`).
- Use it from tools, hooks and background work, once `activate` returned and its contributions
  passed the host's check; a call earlier throws `not-activated`.

Writes are coalesced per view (at most one entry per 100 ms; the final state is always written), so
a loop of `replace` calls is cheap. Each call still does its work synchronously and can throw.

## The pipeline

Every `put`, change and `close` runs the same steps before anything is written, in this order. A
refusal at any step throws an `ExtensionUiError` and the view keeps its last good state.

1. **Copy the authored input once** (`copyAuthoredInput`, at the entry of the call), without
   recursing on it: the author's object is serialized in one read, the text's size is bounded
   (1 MiB), and the copy is that text parsed back. `__proto__` keys, a value that cannot be
   serialized (a cycle, a BigInt, nesting too deep) and code of the author's that throws while the
   value is read are refused. A hostile value is refused, never thrown. **Every later step reads
   the copy only**, so a getter, a Proxy or a `toJSON` that answers differently on each read is
   invoked once and cannot show a check one thing and the registry another. The copy is JSON, as
   the wire is: a field that is `undefined` is gone and a `toJSON` is applied.
2. **Check the header**: the key's charset and length, a declared `kind`, a declared `surface`, the
   title and `ttl` rules of the surface. The owner is the extension's own name; the call carries
   no owner.
3. **Check what the view uses against the manifest**: a component of an extended type it did not
   list in `ui.proposed` (`media` among them), a `frames` source whose stream is not in
   `ui.streams`.
4. **Normalise** (`normaliseView`): log lines become runs with no escape or control character, and
   a `ui.markdown(source)` (at most 20,000 characters; write prose in markdown) becomes core
   components: sections, text runs, lists, code, tables and link runs for `http`, `https` and
   `mailto` only (another link target is plain text, raw HTML is shown as text, an image is a
   link), so the channel and every UI see core components only. A source the parser would be slow
   on (a line nested more than 16 containers deep, thousands of emphasis marks) is refused. Its
   bounds (the view's size, depth and component count) are checked on the normalised tree, and an
   issue is reported at the **authored** component that grew, never inside the expansion: a
   markdown that makes too big a tree is refused at the markdown's own path (`root.children.1`).
   How deep it nests is never a reason to refuse it: the markdown is fitted to the levels the view
   has below where you put it (a heading costs one level, a list nested past what is left is
   written as indented lines), and only one put on the deepest level is refused. The same holds
   for a `replace` and an `append`.
5. **Check what the normalised tree uses**: every action name is one the extension serves
   (`undeclared_action`; a media component's `input.action` is one too), a `danger` button is the child of a `confirm`
   (`danger_without_confirm`; a replacement that is a `danger` button is refused unless it brings
   its own `confirm`, so replace the `confirm`), and a `node-entries` source is on a node of the
   extension's own kinds (`source_not_owned`; a `node-output` source may name any node, as its data
   is served to every reader already).
6. **Hand it to the views registry**, which checks it again with the protocol's fold (ids unique
   across the view, every bound, the entry fitting what a channel stores) and the owner's budgets
   (32 live views, 20,000 entries, 32 MiB), and writes it. Its refusals come back as issues with
   their codes (`unknown_id`, `cannot_append`, `too_many_owner_views`, `budget_exceeded`, …).

## Errors

`ExtensionUiError` has `failure` and `issues: { path, code }[]` (at most 20), and nothing else
that came from the author:

| `failure`         | Meaning                                                                                                                               |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `not-activated`   | Called before `activate` returned and passed the check                                                                                |
| `deactivated`     | The host stopped the extension: every `ui` and `ViewHandle` method throws this                                                        |
| `no-sink`         | The harness keeps no views (no channels), or the registry has stopped                                                                 |
| `undeclared`      | The view uses a kind, surface, action, stream, component or node the extension may not use, or presence was read with no `ui` section |
| `invalid-view`    | The view or the change is wrong; `issues` say where (paths of ids, indexes, field names)                                              |
| `budget-exceeded` | The owner's live views, entries or bytes are spent                                                                                    |

The message and `issues` hold the extension's name (the host's), paths and codes. They never hold
a label, a content string, a key, a payload, an action name, a stream id or the message of an error
the check hit: a path segment is an index, a component id or a field name, and anything else is
shown as `_`.

## Which UIs are attached: presence

`context.ui.presence()` says which UIs follow the conversation's views channel now, as one
aggregate that is a snapshot, never changed after it is read:

```ts
type Presence = {
  subscribers: number; // the UIs that follow the views channel, with or without capabilities
  surfaces: ReadonlySet<'status' | 'panel' | 'notification' | 'prompt'>; // `transcript` is implied
  components: ReadonlySet<ExtendedComponentType>; // the extended ones some UI draws natively
  sources: ReadonlySet<'node-output' | 'node-entries' | 'frames'>;
};
const stop = context.ui.onPresence((presence) => { … }); // called with the NEW presence on a change
```

- A UI is a subscription that follows the views channel, and it counts from the moment its
  subscription has opened until it closes. One that sent no `ui` counts in `subscribers` and adds
  nothing to the sets: it draws the transcript only.
- With nobody attached presence is `{ subscribers: 0 }` and three empty sets, which is also what a
  host that gives no presence source answers. So a reader that needs a UI (a prompt) finds none and fails closed. The terminal and the web UI do not send
  capabilities yet, so until they do the sets stay empty, though `subscribers` counts them.
- `onPresence` does not call the listener with the current presence when it registers; read it with
  `presence()`. The listener runs when the subscriber count or any set changes, and only then. It
  gets a copy of its own. The returned stop is safe to call twice.
- A listener that fails breaks neither the change that told it nor another listener. Whatever it
  throws (an error, a string, `null`, an object that cannot be read), and whatever a promise it
  returns rejects with, is told to the app's reporter (the backend's `onExtensionProblem`), and
  nothing is rethrown, so it cannot stop the process. A reporter that throws is warned about and
  goes no further. The host's option takes the reporter with the source, so an app cannot give one
  without the other; with no presence option at all, presence is empty and no listener is called.
- Listeners run synchronously, on the turn of whatever attached or detached a UI, which is a
  subscribe request: one that blocks stalls that request, and the host cannot stop it. A listener
  that is async is not waited for. An extension holds at most `MAX_PRESENCE_LISTENERS` (32): the one
  past it throws `budget-exceeded`, and a stop frees a slot. The same function registered twice is
  two listeners, each told.
- **Presence is a claim, not a check, and it can lag.** A UI says what it draws, as a client says
  it answers approvals: nothing proves it can. The server keeps no connection state, so a client
  that died without a trace is counted until the server notices: its stream writes a heartbeat
  every 15 seconds, and a write fails or the socket resets only when the network says so; a peer
  that vanished without a reset can last until the operating system's TCP retransmission timeout
  (about 15 minutes on Linux defaults, an estimate, not measured). A UI that reconnects after a
  network drop counts twice for that long. So `surfaces: ['prompt']` is a reason to ask, never a
  proof that the answer will be seen, and an extension that must be answered waits with its own
  timeout and treats presence as a hint.
- Both are held to the manifest like `put`: an extension that declared nothing under `ui` (no view
  kind, surface, stream or proposed component) gets `undeclared`; before `activate` returned
  `not-activated`; after the host stopped it `deactivated`, and its listeners are removed.
- Presence is for deciding whether to ask or show something. It never changes what a view holds: a
  view is the same for every UI, or replaying the views channel would differ by who was attached.

## Lifecycle

When the host stops, drops or fails the extension (`deactivate()`, a roll-back, a collision, a
failed activation, the end of the conversation's main session) it disarms `context.ui` and removes
every view of the extension as `owner-stopped`, before the extension's own `deactivate()` runs. A
`ui` or a handle the extension kept then throws `deactivated`.

An extension's state lives and dies with its process, so a **reopened conversation holds no view
of an extension**: before the extensions activate, the backend removes every extension-owned view
from the stored views channel as `owner-stopped` (after a crash, or when the extension is no
longer installed or enabled, those views would otherwise stay for ever and count against the
owner's caps). An extension that is installed again puts its views again once it is active; the
harness's own views are kept.

## What an extension can not do

- Choose or spoof an owner. The host passes its own name to the registry: there is no field for
  an owner, and `{ by: 'harness' }` is not reachable.
- Touch another extension's view, or bind another extension's node entries.
- Show a kind, surface, action or stream its manifest does not declare, or a `danger` button
  outside a `confirm`.
- Write past the views registry's bounds: its size, depth, component count and budgets.
- Put a view with data (`data` is for overrides and is not offered), a `prompt` view, or an
  extended component (they are not on the wire yet).
- Be a sandbox: an extension is Node code. This is a host-checked gate for what goes through
  `context.ui`; code that imports the runtime and obtains the registry by another route is not
  stopped by it (lint rejects the import in an extension's source, with gaps).

## Testing

`@sheavly/ui`'s helpers test a view without a host (`validateView`, `renderText`, `simulate`: see
[its testing doc](../../ui/docs/testing.md)). To test the calls, give an `ExtensionHost` a `views`
sink and read what was written:

```ts
import { uiWorld, refusalOf } from '@sheavly/extension/testing/ui-world.fake';

const world = await uiWorld({
  extensions: [{ name: 'tests', ui: { views: ['tests.run'], surfaces: ['panel'] } }],
});
world.ui('tests').put({ key: 'run', kind: 'tests.run', surface: 'panel', title: 'Tests', view });

const entries = await world.entries(); // the channel's entries, parsed with the protocol's schema
expect(
  refusalOf(() => world.ui('tests').put({ key: 'x', surface: 'status', view })).issues,
).toEqual([{ path: 'surface', code: 'undeclared_surface' }]);
```

To test presence, give `uiWorld` a `presence` option: `fakePresenceSource` and `presenceOf`
(`@sheavly/extension/testing/presence-source.fake`) make a source a test drives with `set`, whose
`option` is what the host takes and whose `reported` is what its reporter was told.

`outside-consumer-views.test.ts` shows an extension built from public exports only, with its failing
cases. The spec's `validateView(view, manifest)` takes no manifest in the shipped helpers; the
manifest checks are the host's.
