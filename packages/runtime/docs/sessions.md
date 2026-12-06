# Sessions

Every run is a **session** with an id. The main session is the one the UI starts; a **sub-agent** is a nested agent loop started by a session, as a tool call. Every sub-agent is linked to the session that started it, and through it to the main session, so none can float on its own or get lost. The `start_agent`, `report_status` and `message_agent` tools are in [@sheavly/tools](../../tools/docs/sub-agents.md).

## Message correlation

Before a new user prompt, the host calls `sessions.setMessage({ sessionId, messageId })`.
Subsequent stream entries carry that ID. A child inherits its parent's current ID when it starts;
later parent prompts do not reassign existing children. Restoring the stream rebuilds associations
from every entry, not only its retained tail. An entry may carry no ID, because only a typed prompt has one. The identity
is diagnostic metadata, never model input.

## The node registry under the sessions

A session is an **agent node** of the run's `NodeRegistry` (`@sheavly/runtime/nodes/`), and
`SessionRegistry` is the view that keeps the session API and the session ids. The node holds what a
session has (its parent, title, status, state, last outcome, model and times), and the node machine
moves it: starting, going idle, running again, reporting, switching model and ending each go
through the node, so a move the status table does not list is refused there, and an ended session
ends once. The node's state for an ended session is the one its outcome gives (`max_turns` is
`failed`, `interrupted` is `cancelled`); the session reports how its last run ended.

Each node has a **channel**: an in-memory log of `opened`, `updated` and `closed` entries numbered 0,
1, 2 with no gap, each the node as it was then, and the conversation has a **tree channel** with
every node's entries in one order. A channel keeps its newest `MAX_CHANNEL_ENTRIES`; a position
before them, or past the end, is `cursor_out_of_range` and is never clamped. `snapshot()` is every
node and the position to read on from. A registry holds at most `MAX_TREE_NODES` nodes, ended ones
included, since the snapshot holds them all: a node past it is refused (`too_many_nodes`). Room
comes from releasing: at each turn boundary the loop releases the tasks it has delivered or that
were cancelled by the agent in silence, and the sub-agent session of each (`TaskRegistry.takeReleasedAgents`,
which `release` fills, since a released task would otherwise leave its finished session behind). A
sub-agent started through an extension's `child-sessions` scope that no task of `start_agent` runs,
and work that never ends, stay until something releases or ends them; one scope holds at most
`MAX_SCOPE_CHILDREN` (250) sub-agents, a quarter of the bound, so no one extension can fill the
registry for the others. A reopened conversation does not bring back the sessions released before it
closed (`StoredLog.released`), so they do not count. A channel's entries are shared between its
readers and read only by contract. This is the in-memory log of a node's changes. What is stored and
served on an agent's channel is more: the node channel writer also stores each loop event of the
agent's session, so a client follows one node's run by subscribing to its channel; the conversation's
own channels, the tree, usage (what each node's calls have used, counted once from the same
events) and views (what a UI draws, put by whoever holds the registry), are stored beside the nodes'
by `TreeChannelWriter`, `UsageChannelWriter` and `ViewsRegistry`; the combined
stream below holds every session's entries, and is what the terminal reads the transcript from.

Background tasks are nodes of the same registry ([scopes](scopes.md) and the README), so a
command's node sits under the node of the session that started it. A sub-agent's task is told the
session it runs (`StartTask.agentSessionId`, which `start_agent` sets) and takes that session's
node when it is an open agent under the session that owns the task and no other task has taken it;
nothing is paired by the tool call id, which a provider may repeat and an extension may choose. A node's title and status are
made one line of plain text, capped and non-blank as it is made, because a tool call's description
or an agent's report can be anything and the protocol refuses what is not a line. That is the
node's copy: a session reads back the title, status and tool call id it was given, unchanged, so
nothing that reads sessions sees a different text than before nodes existed.

## Sessions

`SessionRegistry` (`@sheavly/runtime/sessions/`) holds the session tree of one main run. A session
is a `SessionRef` (`packages/protocol/src/session/`):

| Field      | What it is                                                    |
| ---------- | ------------------------------------------------------------- |
| `id`       | Unique (a UUID)                                               |
| `parentId` | The session that started it; absent only for the main session |
| `rootId`   | The main session at the top of the tree                       |
| `depth`    | 1 for the main session, 2 for its sub-agents, 3 for theirs    |

The registry also keeps each session's `title`, last reported `status`, `state` (`running`;
`idle` between the prompts of a conversation; or how it ended: `completed`, `interrupted`,
`max_turns`, `failed`), `lastOutcome` (how its last run ended), `modelId` and timestamps.

A session's model is its own: `setModel({ id, modelId })` records it at the session's start and at
each switch, and announces it as `session_model`. A sub-agent's never changes the main session's,
and the other way round. It is announced once per change, so the stream holds the history of
switches, and a restored conversation has each session's last model back. A session that has
ended refuses it (`session_ended`): its model is the one it ran on.

`setModel` also accepts `effort` (low, medium, high or extreme), mirrored on the session and in
`session_model`. An effort-only change is announced too; identical model-and-effort pairs are not.
Each session retains its own effort through the stored stream, independently of other sessions.

`setTitle({ id, title })` retitles a session, which keeps the title as given, as the title it
started with; its node keeps a copy made one line and capped, announced as an update on the tree
(`NodeRegistry.setTitle`, which ignores a node that ended, a title with nothing left and the title
the node has). A session is announced as `session_status`, whose `session` carries the new title,
so a restored conversation has the last title back. A session that has ended ignores it, and an
unknown or released one throws.

A session in a conversation goes `idle` when a prompt's run finishes (`sessions.idle({ id,
outcome })`, a `session_idle` update) and runs again for the next prompt (`sessions.resume(id)`,
`session_resumed`); `resume` refuses a session that is running (`session_running`) or ended.
While idle it accepts messages, kept for its next prompt, but no status reports or sub-agents.
`end` ends it from either state.

- `startMain` starts the main session; `startChild({ parentId, startedByCall, title })` starts a
  sub-agent, recording the tool call in the parent's history that started it. It
  throws if the parent is unknown, has ended, or is at the depth cap.
- Every refusal is a `SessionError` (`@sheavly/runtime/errors/`) with a `reason` (`unknown_session`,
  `duplicate_session` for an id a live session already has, `session_released`, `parent_ended`, `too_deep`, `session_ended`, `session_running`, `not_an_ancestor`, `inbox_full` for a message sent to a full inbox, `outbox_full` and `invalid_notice` for an extension's notices) and the `sessionId` it was
  about, so a caller tells the cases apart without reading the message.
- `release(id)` forgets an ended session and every sub-agent under it, with their queued messages,
  last tokens and message ids, announces each as `session_released`, and returns how many sessions
  went. It throws `session_running` if the session or a sub-agent under it is still open, or a
  command or service started under one of them is, and releases nothing then. Entries already in the combined stream stay, and a filter on an ancestor's
  subtree still matches them; a later `publish` for a released session is refused with
  `session_released`. `isReleased(id)` tells it from an unknown id, and `releasedStarts()` lists them with when each started.
  A conversation that keeps channels records each release on its tree channel too, as a
  `session_released` entry named by the session's id (`TreeChannelWriter.attach` hears the registry
  through its `sessions`), and each agent node, on the tree and on its own channel, carries the
  `sessionId` it runs as: a reopen can read both from the channels.
- `releaseAgent(id)` is what the loop calls once a sub-agent's task is released, its report
  delivered or the task cancelled in silence: the same
  release, but it returns false instead of throwing when a session, or work started under one, is
  still open, and leaves a main session alone. A reopened conversation restores every stored
  session that was not released, in the order they started, and keeps the released ones as
  released.
- `lineage(id)` walks a session up to the main session; `children(id)` lists the ones it started.
- A run takes `session: { registry, ref }`. Without one it starts its own main session. Either
  way the loop ends the session with the run's outcome, and the `done` event carries its ref.
- Tools get the calling session as `context.session`.

## Conversations: one session across prompts

A UI the user keeps talking to runs every prompt in the same main session. `createConversation`
(`@sheavly/host`, see [a conversation across prompts](../../host/docs/harness.md#a-conversation-across-prompts))
does it on this registry: each prompt's run uses `keepSession`, so the loop leaves the session
`idle` when it finishes (however it ended) instead of ending it, and the next prompt `resume`s
it. In between, messages sent to it wait for the next prompt, and its background tasks keep
running and are reported then. The session ends only when the conversation closes, with how its
last prompt ended. One prompt runs at a time: `resume` refuses a running session
(`session_running`).

## Messages and steering

Every session has an **inbox** in the registry, addressed by session id. A message waits there
and is delivered at the session's next model call, without stopping anything: no abort, no
cancel, the current step finishes first. This is how the user steers the main session, and how a
parent steers a running sub-agent ("research dogs", then "focus specifically on puppies").

- **Sending:** `sessions.send({ id, content, from })`. `from` is `'user'`, or the id of the
  sending session, which must be an ancestor of the target: a session steers only its own
  sub-agents (and theirs), never a sibling or its parent. Ended sessions refuse messages. An
  inbox holds at most `MAX_QUEUED_MESSAGES` (100) messages, and `MAX_QUEUED_MESSAGE_CHARS`
  (400,000) characters together, until the loop takes them; past either, while others wait, `send`
  throws `inbox_full` and queues nothing, and emits no `session_message`. A message sent to an empty
  inbox is always queued, however long.
- **The tool:** `message_agent({ session, message })` (`createMessageAgentTool`) sends from the
  calling session. `start_agent` returns the sub-agent's session id for it. Sub-agents below the
  depth cap get the tool too, for their own sub-agents.
- **Delivery:** at the start of each turn, after finished tasks are reported, the loop takes the
  inbox and adds each message to history as a user message. A message from a parent says so, so
  the sub-agent knows it's an update to its task. Each one is a `message_received` event in that
  session's own ordered event stream. The public `inboxText` wrapper keeps user-origin content
  unchanged; its parent-message guidance is rendered by the internal `sessions.prompt.ts` module.
- **Waiting runs wake up:** a run waiting for non-service background tasks also wakes on a
  new message, without cancelling tasks or releasing held groups. A run about to finish takes
  one more turn if a message arrived meanwhile.

For the user steering a sub-agent through the main session: the user messages the main session,
which decides whether to pass it on with `message_agent`. That keeps the main session in charge
of its sub-agents. A host could also call `sessions.send` with `from: 'user'` directly.

## Extension notices and events

An extension (through `@sheavly/extension`'s `emit`, whose sink the app wires) can tell the
session's model something, or show a UI something.

- **A notice** goes into the session's **outbox**, which lives beside its inbox:
  `sessions.queueNotice({ id, notice })` takes an `extension-notice` the extension host already
  checked, and the loop drains it with `sessions.takeNotices(id)` at the next turn, through its
  `extension-notices` delivery contribution, so the stream event and the history entry carry the
  same payload in order. Unlike the inbox it wakes no waiting run: a notice is not a reason to
  run. An idle session keeps it for its next prompt. `queueNotice` **throws** `session_ended` for
  an ended session (and for an unknown or released one) rather than dropping it silently, so the
  extension that emitted it learns it went nowhere. A released session's outbox is dropped.
  The outbox holds at most `MAX_QUEUED_NOTICES` (100) notices per session: it is drained only at
  the next turn, and an idle session keeps its notices for its next prompt, so past the cap
  `queueNotice` throws an `outbox_full` `SessionError` (the emitting extension's `emit.notice`
  call then fails loudly) instead of growing without bound. `queueNotice` also validates the
  notice with the protocol's extension-notice schema, the one history reads back, and throws
  `invalid_notice` (issue paths and codes only) for a malformed one, whoever calls it.
- **An event** is not queued: it is published at once with `sessions.publish`, as an
  `extension_event` with `seq: 0`, the way `storage_failed` is: it belongs to no run, so it has no
  place in a run's order, and the registry numbers its entry in the combined stream. It is not
  stored in history; a stored conversation replays it from the entry log.

## Streaming to a UI: server-sent events

Status lines are small and live, so they're pushed, not polled. `sessions.stream({ signal })`
is a `text/event-stream` body:

```ts
new Response(sessions.stream({ signal }), { headers: { 'content-type': 'text/event-stream' } });
```

It starts with every known session (a UI that connects late catches up), then sends updates
until `signal` aborts. Each event is named `session_started`, `session_status`,
`session_message`, `session_idle`, `session_resumed`, `session_model`, `session_ended` or `session_released`, and has the session id as its event id. Its JSON data is
`{ session }` (the `SessionInfo`), plus `message` for `session_message` and `modelId` for
`session_model`. The demo prints the same
updates, indented by depth.

**Ordering.** Each session's own events (text, tool calls, results, `message_received`) go
through that session's `OrderedQueue`, with that session's `seq`. The registry also orders the
whole tree: `sessions.subscribeEntries(listener)` gets a `StreamEntry`
(`@sheavly/protocol/stream/`) for every session update, for every event any session's loop
releases (the loop calls `sessions.publish`), sub-agents included, for every approval
update (`kind: 'approval'`), for every background task starting and ending (`kind: 'task'`,
`sessions.publishTask`, under the session whose tool started it) and for every change to a
conversation's queued lines (`kind: 'queue'`, `sessions.publishQueue`, under its main session),
in the order they happened.
`createHarness` wires the approval and task registries in; a sub-agent's own tasks join the same
stream. Each entry has one `seq` across the tree (0, 1, 2, ... with no gaps), the `sessionId` it is
about, and the event or update. An event keeps its own session's `seq` too, so a UI can still
follow one session alone.

A UI picks what it follows with the second argument:

- nothing: every session's entries, the whole tree;
- `{ sessionId }`: one session alone, e.g. a sub-agent's panel, in that session's order;
- `{ sessionId, subtree: true }`: a session and every sub-agent under it;
- `replay: true` (with any of these): first every matching entry since the run started, then
  live, so a panel opened late still starts at the beginning.

The registry keeps only the newest `ENTRY_TAIL_SIZE` entries in memory, so a long conversation's
memory stays bounded. Without a store, `replay` starts at the oldest entry still held, not at the
run's start; entries keep their `seq`, so a replay's first `seq` says how many were dropped. Given a
`store` (`new SessionRegistry({ store })`, an `EntryStore` from `@sheavly/core/store/`), it also
writes each entry to it in order, and a replay that reaches further back than memory is read from
the store and delivered a moment later, in order and before any live entry; if the store can't
give every entry it should (a lost write), the replay stops and `subscribeEntries`' `onError`
hears a `StoreError`, rather than show a conversation with a hole in it. If a write fails, the
registry stops writing, keeps everything in memory from then on, and reports it as
`storageFailure`: whoever owns the conversation should stop it rather than let it go on unrecorded.

A stored conversation can be carried on: `new SessionRegistry({ store, resume })` continues from a
`StoredLog`. A reopen builds it from the conversation's channels, not its stream
(`SessionRegistry.readRestoredLog({ store, id, resumedTree })`):

- **The sessions** are the agent nodes of the tree channel, grouped by the session id each carries
  (`sessionId`, written on `node_opened`, `node_updated` and `node_closed`). They are not read from
  the tree the writer holds (`TreeView`), which keeps at most `MAX_TREE_NODES` nodes and drops the
  oldest ended one for a new one, commands and services included: a conversation with a few
  thousand commands would lose its old sub-agents from it. `TreeChannelWriter.readStored` folds
  from the raw entries, beside the tree, every agent node as its newest entry left it, in the order
  the nodes first appeared (`ResumedTree.agents`, `foldStoredTree`): one record per agent node,
  never one per entry, and nothing is dropped; the fold adds to one map and one list in place, so
  it is linear in the entries. A session is often several nodes: a reopen gives the
  main session a new node and keeps its id, and restored sub-agents too, so the nodes are grouped by
  session id, the session standing where its first node does and reading as its last. A node's
  parent is resolved to the session that node was, whichever life it belongs to and wherever that
  node stands (a channel that starts mid-way may show a child before its parent); a node whose
  parent is not among the nodes, or whose parents lead back to itself, is counted as lost
  (`sessionsOfTree`).
- **Released sessions** are the ones the tree channel's `session_released` entries name (the tree
  writer writes one when the registry releases a session, with its parent and start), each as its
  node says, or, for one with no node at all (a tree channel that was cut), as the entry says: its
  id, its parent and its start, read as interrupted so no report is owed for it. And every live
  session whose parent is released, as far down as it goes: a crash between a parent's release and
  its children's leaves children with no entry of their own, and the reopen releases them as the
  registry would have.
- **Last tokens and the last message** of each live session are read from the end of its agent
  channels, the newest first, in windows of 64, 256 and then 1,000 entries until both are found, a
  channel is read whole or the windows end (a store answers a tail of at most `MAX_TAIL`), so no
  channel is read whole to find them. The newest non-summary `usage` event decides the tokens and a
  call that reported none clears them; the last `messageId` on any entry of the channel is the
  message. The window bound does not lose a message: the user message of a run is on its first
  entry, but every item and event the session writes after it carries the same `messageId`, so the
  newest 1,000 entries name it however long the run (a session whose last 1,000 entries are all
  without one has none to name, and the stream would have found an older one). What the message is
  used for after a reopen is the annotation of the entries a session writes next, and a restored
  sub-agent is never run again, so at most the entry of its later release is annotated by it. A
  channel the store cannot read leaves that session's facts unknown, which is counted; so is a
  session none of whose channels holds an entry (a store reads a channel it has no file for as an
  empty one).
- **What could not be put back or read** is counted in `StoredLog.gaps` (`lostSessions`,
  `factsUnknown`), and the host tells the app's log once per reopen (`restore_gaps`, counts only).
- **Numbering** carries on from `EntryStore.next()`, the end of the stream file, and the log keeps
  none of its entries in memory (a replay reads them from the store). `next()` trusts the newest
  line and does not check the lines before it, so a stream with a gap reopens, and its first write
  then fails (`skips from`): the registry reports it as `storageFailure`, the host announces it once
  as `storage_failed` and the conversation refuses prompts, keeping what it restored in memory,
  until it is recovered. Before, such a stream failed the reopen itself. This is transitional: the
  stream is only read by the comparison and the fallback below, and is removed after them.
- **A conversation stored before the session id** (its agent nodes carry none) puts back its main
  agent under a new id, written from then on (the stream's older entries stay under the old id, which
  the registry no longer knows), and its sub-agents as lost: they are not sessions of the reopened
  registry, they are not owed a report, they are counted (`gaps.lostSessions`, told on every reopen
  as long as their nodes are on the tree without an id), and they stay on the tree as it left them
  (open ones are closed as `lost`). To bring such a conversation up to date, remove its `channels/` folder
  and run `sheavly conversations migrate` again: the migration builds the channels, with ids, from
  the stream and never changes the originals.
- **A conversation with no tree to restore from** (never given channels, or a tree that cannot be
  gone on from) is read from its stream, as before: `SessionRegistry.readStoredLog(store)` reads its
  entries once, in order, and the rest below is how that log reads. That is a legacy path for a
  conversation that already lost its channels: the sub-agents it restores get new nodes with new,
  empty agent channels, so the next reopen (which restores from the channels it wrote) has no last
  tokens or message for any session until they report again. A test pins this.

Numbering carries on from the last
stored entry, the newest entries are the ones in memory, and every session is back as its last
update left it. The main session is idle for its next prompt (`restoredMain()` is its ref). A
sub-agent that was still open when the process ended is closed as `lost` in its node (`lose`, the
only way a node becomes `lost`), reads as `interrupted` as a session (the nearest state a session
has), and is announced in the stream: it is not run again, since what it was doing is gone. If its report never reached the
parent's history, `Conversations.reopen` (host) appends an `agent-report` notice for it, read from
the sub-agent's stored history and with no task id, so the next prompt tells the model once. A
report counts as delivered when a notice in the history names the sub-agent's session (an
`agent-report`, or a `task-finished` whose task carries `agentSessionId`), never by the tool call
that started it, which a provider repeats; a conversation stored before the task carried its
session tells a failed sub-agent's end once more. Stored entries with a gap throw
a `StoreError` instead of resuming a conversation with a hole in it.

Sessions that were released come back as released (`StoredLog.released`), not live, so a long
conversation does not carry every sub-agent it ever had and they do not count toward the node bound.
A sub-agent whose parent was released but whose own release was never written (a crash between the
two writes) comes back released too. The reopen still owes the report of a released sub-agent whose
notice never reached the history (the loop releases a sub-agent as its notice enters the history, and
a crash can keep the release and lose the write), except one that ended `interrupted`: a task
cancelled by the agent itself is released with no notice by design. A stored log that
is otherwise corrupt (a session whose parent was never stored, an id stored twice, an ended session
with no end time) fails the reopen loudly with a `SessionError` or `NodeError` rather than being
repaired.

The registry also keeps each session's last reported tokens: `lastTokens(id)` is what the session's
newest `usage` event carried, not a total. A call that reported none clears it, since the old
numbers no longer say how full the context is. It belongs to the session, not to a run, so a
conversation's next prompt (a new run on the same session) and a reopened conversation (read back
from the agent channels, or the stream) still have it. The loop uses it to tell the agent how full its context is.
`forgetLastTokens(id)` clears it on request, for when the history it described was replaced (a
summary): the next call reports its own. It is held in memory only, so a conversation reopened
before that call reads the stored, older numbers.

A `done` in the combined stream has no `messages`, for live listeners and replay alike
(`EntryEvent` in `@sheavly/protocol`). Each prompt's `done` would otherwise hold the whole history
so far, and a kept log would grow with the square of a long conversation. The history comes from
whoever ran the loop: the run's own `done`, or `conversation.messages`.

Following only the main session needs none of this: the main run's own `streamAgent` stream
has only its events, and its sub-agents work in the background (shown by their session updates).
Each entry a listener gets is a frozen copy, so a listener can't change what the run holds. A
listener that throws doesn't reach the run or the other listeners; its error is rethrown on its
own as an uncaught error, so it still fails loudly.

The combined stream is not served over HTTP: a client reads a conversation's channels through the
subscription route.

## The run feed: events and items, in one order

A session's loop also makes **items** (a reply's text, the model's reasoning, a tool call with its
result; `ItemEvent` in `@sheavly/protocol/item/`). The channel writers hear the loop through one
ordered **run feed** (`RunFeed`, `run-feed.service.ts`), beside the combined stream and never in
it: nothing in it is numbered, kept or replayed. Each thing the loop tells the registry reaches it
as a `FeedRecord` (`sessionId`, `messageId`, `at`, and either `event`, an `EntryEvent` as the
stream keeps it, `done` without its `messages`, or `item`, an `ItemEvent`):

- `sessions.publish` (events) feeds it after it has added the stream entry, and the record carries
  the entry's `at` and `messageId`, so the time is read once. It still throws for an unknown or
  released session.
- `sessions.publishItem({ sessionId, event })` feeds it with the user message the session is
  associated with now (`messageId`, undefined when there is none) and the time it was told. An item
  of an unknown or released session is dropped, where `publish` refuses an event: an event is what
  a run is made of and one that cannot be published fails it, but nothing waits for an item, so
  one that cannot be told must not fail the run or leave its tools running. With no listener an
  item is not even stamped.
- `sessions.subscribeRun(listener)` hears each record from then on and returns a function that
  stops it. There is no replay and nothing is kept: a record that happened before the subscription
  is not told. It is for the channel writers (`NodeChannelWriter`, `UsageChannelWriter`) only: a
  scoped view of the registry an extension is given has no `subscribeRun`, as it has no
  `subscribeEntries`.
- **One order.** Listeners are called synchronously at the publish, so what one hears is the order
  the loop made things in, events and items together: the writer depends on it (an item completes
  before the run's `done`, the live window is told before an event is stored, the `done` closes the
  channel).
- **A publish from inside a listener is queued.** The outermost publish delivers the records in the
  order they were queued; a record published while another is being delivered is appended and
  heard after that record has reached every listener, so all listeners see one order. (It is not
  delivered depth first, ahead of the listeners the outer record has not reached yet.) A listener
  that throws leaves the queue usable. No listener publishes from inside another today; the rule
  is for the one that will. A listener that stops while a record is being delivered is not told
  that record.
- An item is never an entry of the combined stream: it takes no `seq`, is not in the entry log or
  the store, and does not count as the session's last tokens. A listener of `subscribeEntries`
  hears exactly what it heard before.
- A listener that throws is isolated as the others are: it reaches neither the publisher nor the
  other listeners, and its error is rethrown on its own as an uncaught error. Every listener is
  handed one frozen copy of the record, as entries are: a tool call's item holds the call's input,
  the reasoning state and the artifacts, which are the run's own objects (the history's and the
  next model call's), and a listener must not be able to change them. The copy is made only when
  something listens: the loop publishes an item for each chunk and tool, so with no listener
  nothing is copied. A copy that cannot be made (a function or symbol in a tool's input or
  artifacts, or nesting too deep) degrades the record: a tool call item is tried without its
  input, then also without its result, then as its header alone; reasoning without its state. What
  is left out is marked `omitted` with an unknown size (at least 1), so the stored and served item
  shows it. An event that cannot be copied is not failed either: the properties that cannot be
  copied are left out of it, and one whose required part cannot be copied is not told. Nothing is
  rethrown: every listener, the channel writer among them, still hears the record, and the failure
  is reported nowhere else. (While the stream is kept, the stream entry of such an event is still
  refused first, as it was.)

### The channel writer stores them, and sends the rest live

`NodeChannelWriter.attach` requires a `run` source (`RunSource`: `subscribeRun` and `nodeIdOf`,
which `SessionRegistry` has) and subscribes to it once; the host gives it the sessions. The agent
channels the writer begins are always in the item form, and the writer (`hear`) hears every record,
maps its session to its agent channel, stores each completed item and sends what is not stored
to the channel's followers as `{ type: 'live', event }` channel events, told at the moment it
decides to send them (they have no `ordinal`: a `live` event is outside the log). A channel is in
one form only, never both, so a reply is not stored twice and a reader that draws the live text
does not draw the stored one again. The earlier form, which stored the loop's events and merged
streamed text in a window, is what releases before items wrote: the writer never writes it, and
only the migration (`migration.md`) reads it.

- **The form is the writer's when it begins the channel**: the `opened` entry carries `format`
  (`ITEM_CHANNEL_FORMAT`). The writer never resumes a channel (a reopened conversation's main
  agent is a new node, so it begins a new channel), so it does not read a form back.
- **A completed item is one `item` entry**, with the `messageId` the registry published it with,
  numbered as every entry of the channel is and written through the same chain, so a failed write
  ends the channel as for any entry. The live window is told first, then the entry is made: the
  order stored is the order told (items are published at the moment they happen, and events as the
  stream releases them). The entry is made by `itemEntry` (`item-entry.utils.ts`): an item that
  does not fit an entry keeps its header and drops what is large, marked omitted with its size (a
  tool's result, then its input; a reasoning item's replay state), and the header's fields are cut
  to their bounds. A launched task has no result to drop: its `info.output` (the last
  `MAX_TASK_PREVIEW_OUTPUT_CHARS`), then its `command`, `error`, `description` and `reason` and its
  output log's `reason` (the first `MAX_TASK_PREVIEW_TEXT_CHARS` each) are cut to previews, one
  after the other (`taskInfoPreviews`), never the whole item refused; the bounds are sized so the
  last form always fits. A form JSON cannot measure (a BigInt in a result's artifacts) is taken as
  too large, so the value is dropped like a large one, with a size that needs no JSON. An item the
  entry's schema refuses is the only one that ends the channel, as an event JSON cannot write
  does.
- **An item completing after its agent ended** (the loop settles a call its end interrupted, then
  sends the run's `done`) is stored, before the `closed` entry, as the `done` is: an item reads
  the same state an event does, and tells nothing live of it.
- **The events the items replace are not stored**: `text_delta`, `reasoning`,
  `tool_call_started`, `tool_batch`, `tool_result` and `task_running` (`ITEM_REPLACED_EVENT_TYPES`).
  The loop still publishes them to the combined stream, the hooks, the replay and the workbook,
  and the writer still hears them and skips them (`isReplacedByItem`); a stored channel of the
  earlier form holds them, which the migration reads. Every other event is stored as an `event`
  entry, and one too large for an entry as an `event_omitted` marker that holds its type, its
  `seq` and its size.
- **A channel with no `closed` entry of a form this release does not know** (`closeLost`) is data of
  a newer release: it is left as it is and listed in `unsupported`, where one of a form it knows,
  or of the earlier one, is closed as `lost`.

- **Message.** `item_started` at once. Its `item_delta`s are coalesced in a 50 ms window
  (`TEXT_DELTA_WINDOW_MS`): consecutive deltas of one item, each starting where
  the last ended, become one delta with the first's `offset` and the texts joined; one that does
  not follow starts a new window. The window is told before the item completes, before another
  item starts, and before whatever else the channel takes after it (a loop event, `run_started`, an
  update of the node, its close, `flush()`), so the order told is the order things happened.
- **Tool call.** `item_started` with its header at once.
- **Reasoning** is born whole and is not sent live or held.
- **`item_completed` is not sent live.** The completed item is the stored entry's; hearing it
  closes the item the writer holds, after the window was told, and stores it.
- **Open items.** `openItems(channel)` is what a subscriber that starts now is told: for each item in
  progress, in start order, its `item_started` and, for a message with text, one `item_delta` at
  offset 0 with all the text so far, the part still in the window included, so a reader that has
  some of it drops it by offset. At most one message is open for an agent (a second start replaces
  it), at most `MAX_OPEN_TOOL_ITEMS` tool items (one past it is not tracked, sent or in a
  snapshot), and a message's tracked text stops growing at `MAX_ITEM_TEXT_CHARS` or at a delta
  that does not follow it; a delta that ends past `MAX_ITEM_TEXT_CHARS` is neither held nor sent,
  since a frame holds no more. An agent's open items are dropped when its run's `done` is heard, when
  its node ends and when its channel fails; an item of a node with no channel the writer writes, or
  of one that ended or failed, is ignored. Nothing here has a throwing path for an item the loop
  makes; a listener's error, as for every registry listener, is rethrown on its own as an uncaught
  one.
