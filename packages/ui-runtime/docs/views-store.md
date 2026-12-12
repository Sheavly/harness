# The runtime and its views store

`createUiRuntime({ feed, capabilities, widthClass? })` (spec
[§11.1–§11.2](../../../docs/ui-framework.md#111-feeding-the-runtime-without-depending-on-the-transport))
holds the views of a conversation for one UI and says what to draw.

## The port: `ViewFeed`

The runtime never imports `@sheavly/client` (a transport: only an app may depend on it), so it
declares what it needs and the app wires it from the client:

```ts
type ViewFeed = {
  subscribe(listener: (event: ViewFeedEvent) => void): () => void;
  requestSnapshot(): void; // the client's `from: snapshot`
};
type ViewFeedEvent = { type: 'snapshot'; snapshot: unknown } | { type: 'entry'; entry: unknown };
```

Both events are `unknown` on purpose: the runtime validates every event (below), so a source
passes on what it received and never parses. `subscribe` returns the stop function; the runtime
subscribes when it is created and stops when `close()` is called.

**The contract a feed keeps.**

- `subscribe` delivers a snapshot first and then every entry after the snapshot's cursor, in order.
- `requestSnapshot()` is answered by a snapshot followed by every entry after **that** snapshot's
  cursor. The runtime drops the entries that arrive while it is `resyncing` and are newer than the
  answering snapshot (counted `droppedWhileResyncing`), so a feed that does not replay them loses
  them for good.
- A channel that restarts its numbering sends an `opened` entry. An entry whose cursor is at or
  before the held snapshot's is stale: it is counted (`staleEntries`) and never applied. A feed that
  restarts its cursors without `opened` (or a fresh snapshot) freezes the views, and the only sign
  is `staleEntries` growing while `state()` stays `live`.

**Where this differs from the spec.** §11.1 sketches `ViewFeed` as `current(): ViewsState` +
`onChange` + `ended`, with the fold done by the client's `watchViews`. The issue puts the fold in
the runtime (it folds entries with `applyViewEntry` and resyncs through the port), so the port is
the raw feed and the resync request instead. The spec's `SourcePort` is here too, as a separate
option of `createUiRuntime` ([live sources](live-sources.md)), and so is the `ActionPort`
([actions](actions.md)); the `AttachmentPort` is not here.

## The fold

Entries go through the protocol's `applyViewEntry`, never a copy of it: a put replaces a view of a
higher revision and keeps the `placedAt` of its first put, a patch applies only on the revision
after the one held, a removal drops the view, `opened` leaves none. `closed` does not end the feed:
a `view_put` after it is applied and the store holds a view again. A snapshot replaces the held
views, each valid view kept and each invalid or repeated one left out and counted; that holds for
an unsolicited snapshot while `live` too, which replaces all views.

**Resync.** A refusal whose `resync` is true (`stale`, `out_of_order`, `unknown_view`) means the
state here and the writer's have parted: the runtime calls `feed.requestSnapshot()` and ignores
entries, counted, until a snapshot arrives. A refusal no snapshot would cure (`unknown_id`,
`invalid_view`, ...) is counted and nothing else.

- **The snapshot's position.** A snapshot says the entry it covers up to (its `cursor`). An entry
  at or before that position is a replay: it is ignored and counted (`staleEntries`), never a
  refusal and never a resync. (The position is the views channel's own cursor, which an entry
  carries too; `order` is the conversation-wide write order and is not comparable with it.) An
  `opened` entry starts the channel over and is never a replay.
- **Bounded.** A feed that answers each request at once with a snapshot that leads to the same
  refusal would be asked for ever. Any snapshot clears `resyncing`, but the count of consecutive
  requests resets only when an entry **applies**. Past `MAX_RESYNC_REQUESTS_IN_A_ROW` (3), further
  entries the store cannot apply are withheld (counted `resyncsWithheld`, no request made, the
  state `resyncing`) until an entry applies, a snapshot arrives or the app calls `resync()`.
- **A feed that throws.** If `requestSnapshot()` throws, it is counted (`snapshotRequestErrors`),
  never reaches the feed's caller, and the store stays `resyncing`.
- **Visible.** `runtime.state()` is `'live'` or `'resyncing'`, and `runtime.subscribeState(listener)`
  is called when it changes. The package has no timers, so a feed that never answers leaves the
  runtime `resyncing`: **the app owns any timeout**. When its own timer fires it calls
  `runtime.resync()`, which asks the feed for the snapshot again and enters `resyncing`. A UI can
  show "reconnecting" from `state()`.

**Hostile input.** `readFeedEvent` checks an event against the views channel's own schemas, which
bound a view's size, depth and count before any recursive parse (zod's recursive JSON schema
overflows the stack on deep values, at a depth that depends on the Node build). A value over
262,144 bytes, a cycle, a BigInt or a value nested far past any stack is `invalid`. The feed
callback the runtime gives `subscribe` **never throws**: whatever an event is (an object whose
getter or `toJSON` throws when read, say), an unexpected throw is counted (`errors`) and the event
dropped (an event whose handling throws changes nothing). `runtime.diagnostics()` says how many events were invalid, how many snapshot views were
left out, the views refused for an unknown component where only a core one fits, the unknown
components it degraded, the refusals by code, the resync requests and
the entries dropped while waiting, the stale entries, and the throws caught (`errors`,
`listenerErrors`, `snapshotRequestErrors`): counts only, never a value or a message.

**What happens to a view with a component this version does not know.** The protocol keeps it:
wherever a container holds components (the root, `stack` and `section` children, `list` items, and
the children and `fallback` of another unknown component), the schemas parse a component of a
well-formed unknown type as an opaque node (`type`, `id`, `alt`, `fallback`, `children`, and
nothing else of what the writer sent), the fold holds the view, and a patch may address an id
inside it. `resolve` then degrades the node as spec §9.3 says (its `fallback`, else its `alt`,
else a muted `[type not shown]` marker; **never its children**, which a future gate may hold: see
[the catalogue doc](catalogue-and-resolve.md)), so a snapshot, a put and a later update from a
newer writer all reach the UI as core components, and **the unknown type never reaches the
catalogue**. Nothing is refused and the held view is replaced by an update that adds one.

- `unknownComponents` counts the unknown nodes `resolve` degraded (the outermost ones: what is
  inside an unknown node is never reached). Each view's nodes are counted when it is first held
  (a put or a snapshot), and after that only what a later record of the same view holds beyond
  what was counted for it: a view with 2 unknown nodes put once and patched 5 times on an
  unrelated part counts 2, and a patch that adds a third counts 3. The count for a view is what
  its latest record holds, so a record with fewer lowers it (and a replacement by another unknown
  node is not counted again); a view that is removed is counted afresh if it is put again. It is
  not counted for each draw.
- An unknown component where only a core one fits (a table cell, a `kv` value, an action of a
  `section` or a row, a `confirm`'s child) cannot be degraded in place, so the protocol still
  refuses the view: it is not held, an update of that kind leaves the old content, and the
  runtime counts it apart from damage as `unknownComponentViews` (for snapshot views and entries).
- A type that is no well-formed type name, a malformed KNOWN component, and a node nested or
  sized past the bounds are damage: `invalidEvents` or `invalidSnapshotViews`, never a throw. A view
  that has both an unknown component where only a core one fits and a schema-only error elsewhere
  (a `text` whose `content` is a number) counts as unknown: the protocol's check returns at the
  first, so it never reads the rest of a tree it will refuse. Either way the view is refused.

## What a UI reads

- `views(surface)`: the views this UI places on a surface, resolved for it (core components
  only, the width class applied), ordered by `placedAt` and then owner and key. The array is the
  same one until something on the surface changes, so it is a store snapshot.
- `view(ref)`: one view by owner and key; the same object until that view changes.
- A resolved view carries its header as the writer sent it: `anchor` (`{ node }`, the node whose
  card the writer asked to draw it with) and `ttl` (a notification's lifetime in milliseconds)
  are present only when the view has them. The runtime draws nothing with them and starts no
  timer: a UI places an anchored view and the host removes an expired notification. Both come
  from the view's record, so a patch (which changes the root only) keeps them, and a view that
  neither put nor snapshot gave them has neither key.
- `subscribeView({ ref, listener })`: called when **that** view is put, patched, replaced by a
  snapshot or removed, and for no other view's change (a snapshot that repeats what is held calls
  no one). It may be subscribed before the view exists.
- `subscribeSurface({ surface, listener })`: any view placed on the surface is added, changed,
  reordered or removed.
- `state()` and `subscribeState(listener)`: `'live'` or `'resyncing'` (see Resync).
- `resync()`: asks the feed for the snapshot again and enters `resyncing`; the app calls it when its
  own timer says the feed has been silent too long.
- `close()`: stops the feed, drops every listener, and ignores what a feed still delivers. Called
  inside a notification, it stops the rest of that round and anything else the event would do
  (it asks the feed for no snapshot).

A listener takes no argument (a UI re-reads, as `useSyncExternalStore` does). Each subscription is
its own, so the same function subscribed twice is called twice and each unsubscribe removes only
its own. The state is updated before any listener is called, and each listener is called on its own: one that throws is counted
(`listenerErrors`) and does not stop the others or the store. A listener may re-enter the runtime
(read `views()`, subscribe, unsubscribe, `close()`) during a notification.

## Surfaces a UI does not draw (spec §8.1)

`capabilities.surfaces` lists the optional surfaces the UI draws; `transcript` is every UI's. A
view is placed on the surface it declared if the UI draws it, else: a `status` or a `panel` goes
to the transcript; a `notification` goes to the status line when the UI has one and its root fits
a line (a `text`, a `progress` or a stack of them), else to the transcript. A `status` view whose
root is more than a line holds goes to the transcript too (a surface is a hint plus constraints,
never a command). `ResolvedView.surface` is where it was placed, `declaredSurface` where the
writer put it. The expiry of a notification is the host's `view_removed`; the runtime has no timer.
