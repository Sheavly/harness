# Sessions

Every run is a **session** with an id. The main session is the one the UI starts; a **sub-agent** is a nested agent loop started by a session, as a tool call. Every sub-agent is linked to the session that started it, and through it to the main session, so none can float on its own or get lost. The `start_agent`, `report_status` and `control` tools are in [@sheavly/tools](../../tools/docs/sub-agents.md).

## Message correlation

Before a new user prompt, the host calls `sessions.setMessage({ sessionId, messageId })`.
Every record of the run feed made after that carries that ID (`messageId`), and `messageOf(id)`
reads it. A child inherits its parent's current ID when it starts; later parent prompts do not
reassign existing children. A reopen reads each session's last message back from the end of its
agent channels, whose entries carry it. A record may carry no ID, because only a typed prompt has
one. The identity is diagnostic metadata, never model input.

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
by `TreeChannelWriter`, `UsageChannelWriter` and `ViewsRegistry`. These channels are all a
conversation stores: nothing writes a combined stream of every session's entries any more.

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
and the other way round. It is announced once per change, to the listeners of `subscribe`, and a
restored conversation has each session's last model back (the node holds it). A session that has
ended refuses it (`session_ended`): its model is the one it ran on.

`setModel` also accepts `effort` (low, medium, high or extreme), mirrored on the session and in
`session_model`. An effort-only change is announced too; identical model-and-effort pairs are not.
Each session retains its own effort through the stored node, independently of other sessions.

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

- `startMain` starts the main session; `startChild({ parentId, startedByCall, title, model? })` starts a
  sub-agent, recording the tool call in the parent's history that started it. With a `model` the
  child's node and its `session_started` announcement carry it from the start (a card drawn for the
  start can name it); `setModel` records a later switch. It
  throws if the parent is unknown, has ended, or is at the depth cap.
- Every refusal is a `SessionError` (`@sheavly/runtime/errors/`) with a `reason` (`unknown_session`,
  `duplicate_session` for an id a live session already has, `session_released`, `parent_ended`, `too_deep`, `session_ended`, `session_running`, `not_an_ancestor`, `inbox_full` for a message sent to a full inbox, `outbox_full` and `invalid_notice` for an extension's notices, `unpublishable_event` for an event the run feed cannot copy) and the `sessionId` it was
  about, so a caller tells the cases apart without reading the message.
- `release(id)` forgets an ended session and every sub-agent under it, with their queued messages,
  last tokens and message ids, announces each as `session_released`, and returns how many sessions
  went. It throws `session_running` if the session or a sub-agent under it is still open, or a
  command or service started under one of them is, and releases nothing then. A later `publish`
  for a released session is refused with `session_released`. `isReleased(id)` tells it from an unknown id, and `releasedStarts()` lists them with when each started.
  A conversation that keeps channels records each release on its tree channel too, as a
  `session_released` entry named by the session's id (`TreeChannelWriter.attach` hears the registry
  through its `sessions`), and each agent node, on the tree and on its own channel, carries the
  `sessionId` it runs as: a reopen can read both from the channels.
- `releaseAgent(id)` is what the loop calls once a sub-agent's task is released, its report
  delivered or the task cancelled in silence: the same
  release, but it returns false instead of throwing when a session, or work started under one, is
  still open, and leaves a main session alone. A reopened conversation restores every stored
  session that was not released, in the order they started, and keeps the released ones as
  released. A restored session that the log says goes on (`StoredLog.openNodes`) keeps its node id
  (`SessionNodes.restore({ session, nodeId })`, `NodeRegistry.restore` with `RestoredNode.id`,
  accepted by `NodeIds.adopt({ id, kind })`, which needs the kind's letter, so an agent's id is
  `a<number>`). `restoreSessions` never throws for what the stored data holds. It puts the
  sessions back parents first (`parentsFirst`: the stored order, but a parent before its
  children), and a node id the registry refuses (`invalid_node_id`: the counter never issued it;
  `duplicate_node`: a live node has its number, under any letter) leaves that session restored as
  one that does not go on (a sub-agent ends as its last run did, the main session gets a new
  node), and so is every session under it. A session the registry or the session table refuses
  altogether (`SessionError` or `NodeError`: a parent that was never stored or not put back, an id
  stored twice, no room for another node, a state that contradicts its times) is left out with
  everything under it; any other error is a bug and is thrown. A stored idle session with no
  `lastOutcome` comes back `interrupted`, since an idle agent needs an outcome.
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
- **The tool:** `control({ id, action: 'message', text })` sends from the calling session. `id` is
  the sub-agent's node id, which `start_agent` answers (`(node cN, depth D)`) and `nodes` lists.
  Sub-agents below the depth cap get the tool too, for their own sub-agents. To an idle sub-agent
  (its run completed or was interrupted for a correction, and the report delivered) the starter's
  message is the prompt of its next run (see "Continuing an idle sub-agent" in `@sheavly/tools`'
  sub-agents doc). `control`'s `close` goes through `ChildSessionScope.close`, which calls
  `SessionRegistry.closeAgent(id)`: it ends the sub-agent and every idle session under it as
  completed, then releases them, and answers false and changes nothing while one is running. A
  run that failed, hit a limit or was cancelled ends its session instead of staying idle.
- **Delivery:** at the start of each turn, after finished tasks are reported, the loop takes the
  inbox and adds each message to history as a user message. A message from a parent says so, so
  the sub-agent knows it's an update to its task. Each one is a `message_received` event in that
  session's own ordered events. The public `inboxText` wrapper keeps user-origin content
  unchanged; its parent-message guidance is rendered by the internal `sessions.prompt.ts` module.
- **Waiting runs wake up:** a run waiting for non-service background tasks also wakes on a
  new message, without cancelling tasks or releasing held groups. A run about to finish takes
  one more turn if a message arrived meanwhile.

For the user steering a sub-agent through the main session: the user messages the main session,
which decides whether to pass it on with `control`. That keeps the main session in charge
of its sub-agents. A host could also call `sessions.send` with `from: 'user'` directly.

## Extension notices and events

An extension (through `@sheavly/extension`'s `emit`, whose sink the app wires) can tell the
session's model something, or show a UI something.

- **A notice** goes into the session's **outbox**, which lives beside its inbox:
  `sessions.queueNotice({ id, notice })` takes an `extension-notice` the extension host already
  checked, and the loop drains it with `sessions.takeNotices(id)` at the next turn, through its
  `extension-notices` delivery contribution, so the published event and the history entry carry the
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
  place in a run's order. It reaches the run feed like any event, so the channel writers store it;
  it is not stored in history.

## Listening to the sessions

Nothing in the registry is numbered, kept or replayed: a listener hears what happens from the
moment it subscribes, and what a conversation stores is what the channel writers make of the run
feed (below). There are four places to listen, each with its own order:

- **Session updates:** `sessions.subscribe(listener)` hears each update (`session_started`,
  `session_status`, `session_message`, `session_idle`, `session_resumed`, `session_model`,
  `session_ended`, `session_released`) as it happens, in the order the registry made them, with a
  copy of the session as it was then (`{ type, session }`, plus `message` for `session_message` and
  `modelId` for `session_model`). Returns a function that stops it. A listener that throws reaches
  neither the registry nor the other listeners; its error is rethrown on its own as an uncaught
  error, so it still fails loudly.
- **The run feed:** `sessions.subscribeRun(listener)`, below: every event and item a loop makes, in
  one order.
- **Tasks:** `tasks.observe(listener)` hears each background task starting and ending, in order.
- **Approvals:** `approvals.observe(listener)` hears each approval requested, answered or given
  up on, in order.

None of the four is ordered relative to another: a UI that needs two orders reads the channels,
which carry them (the tree channel holds the nodes, the agent channels the events and items, each
stamped with its place in the conversation's write order).

A stored conversation can be carried on: `new SessionRegistry({ resume })` continues from a
`StoredLog`. A reopen builds it from the conversation's channels, which are what a conversation
stores (`SessionRegistry.readRestoredLog({ store, id, resumedTree })`):

- **The sessions** are the agent nodes of the tree channel, grouped by the session id each carries
  (`sessionId`, written on `node_opened`, `node_updated` and `node_closed`). They are not read from
  the tree the writer holds (`TreeView`), which keeps at most `MAX_TREE_NODES` nodes and drops the
  oldest ended one for a new one, commands and services included: a conversation with a few
  thousand commands would lose its old sub-agents from it. `TreeChannelWriter.readStored` folds
  from the raw entries, beside the tree, every agent node as its newest entry left it, in the order
  the nodes first appeared (`ResumedTree.agents`, `foldStoredTree`): one record per agent node,
  never one per entry, and nothing is dropped; the fold adds to one map and one list in place, so
  it is linear in the entries. Beside each agent node the fold keeps the `at` of the entry that gave
  it its current state (`ResumedTree.stateSince`): a new node, or an entry whose state differs from
  the node's before it. A title, status or model change while idle writes an entry too (a message
  queued to an idle agent writes none) and does not move it. A session is several nodes when a
  reopen could not go on with it (a main session an earlier release ended with its conversation
  gets a new node and keeps its id), so the nodes are grouped by session id, the session standing
  where its first node does and reading as its last. `TreeSessions.openNodes` (`StoredLog.openNodes`) names the sessions a reopen goes on
  with and the node each had: a session whose newest node is `running` or `idle`, with a
  `sessionId`, that is not released, and that is the main session or hangs from the node its parent
  session goes on with; a stored conversation whose children hang from a node that did not go on
  has none of them, and its sub-agents end as before. A session is also left out (never an error)
  when its node id is not an agent's counter id (`a<number>`), has a number another open session's
  node has, or when it is deeper than `MAX_SESSION_DEPTH`. Whether the counter issued the number is
  known only to the registry, so `restoreSessions` falls back for that (see `releaseAgent` above).
  `StoredLog.idleSince` gives each of those sessions whose newest node is `idle` the stored time of
  that state (`TreeSessions.idleSince`, from `stateSince`); a session that was `running` has none,
  since its reopen idles it and writes that entry, which the next reopen reads. A reopen that
  changes nothing writes nothing, so reopening again and again never moves it. The
  stream-of-the-earlier-form fallback has no `openNodes` and no `idleSince`. A node's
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
  without one has none to name). What the message is
  used for after a reopen is the annotation of the entries a session writes next, and a restored
  sub-agent is never run again, so at most the entry of its later release is annotated by it. A
  channel the store cannot read leaves that session's facts unknown, which is counted; so is a
  session none of whose channels holds an entry (a store reads a channel it has no file for as an
  empty one).
- **What could not be put back or read** is counted in `StoredLog.gaps` (`lostSessions`,
  `factsUnknown`), and the host tells the app's log once per reopen (`restore_gaps`, counts only).
- **Nothing is numbered by the registry.** What a conversation stores is written by the channel
  writers, each channel numbering its own entries; the registry keeps no log of its own and a new
  conversation has no `stream.jsonl`.
- **A conversation stored before the session id** (its agent nodes carry none) puts back its main
  agent under a new id, written from then on (the channels' older entries stay under the old id, which
  the registry no longer knows), and its sub-agents as lost: they are not sessions of the reopened
  registry, they are not owed a report, they are counted (`gaps.lostSessions`, told on every reopen
  as long as their nodes are on the tree without an id), and they stay on the tree as it left them
  (open ones are closed as `lost`). To bring such a conversation up to date, remove its `channels/` folder
  and run `sheavly conversations migrate` again: the migration builds the channels, with ids, from
  the stream and never changes the originals.
- **A conversation with no tree to restore from** (never given channels, or a tree that cannot be
  gone on from) is read from the stream of the earlier form, the only reopen that reads it:
  `SessionRegistry.readStoredLog(legacyStream)` reads its entries once, in order, and the rest
  below is how that log reads. That is a fallback for a conversation that already lost its
  channels: the sub-agents it restores get new nodes with new, empty agent channels, so the next
  reopen (which restores from the channels it wrote) has no last tokens or message for any session
  until they report again. A test pins this. The stream is otherwise read only by the migration.
  The tree this reopen writes says what the stream said (`TreeChannelWriter.attach`, for a tree
  with nothing stored): a `node_closed` for each sub-agent that had ended or was closed as `lost`,
  and a `session_released` for each released session (`SessionRegistry.releasedSessions`), so the
  reopen after it restores the same sessions from the tree instead of finding the main agent alone.
  A released session has no node there, as it has none in the registry (the migration writes one),
  so it comes back from its release entry alone, as an interrupted session with no title.
  A conversation that has agent channels and no tree is not left to this fallback: the host's
  migration (`sheavly conversations migrate`, and the reopen's) gives it a tree first, from the
  stream and the channels it has, with the same sessions and releases and nodes named by those
  channels (`ExistingChannelsTree`, [migration](migration.md#a-conversation-with-agent-channels-and-no-tree)),
  so the fallback is left to a conversation whose stream could not be read or whose tree is damaged.

Every session is back as its last update left it. The main session is idle for its next prompt
(`restoredMain()` is its ref), under the node it had when the log goes on with it. A sub-agent the
log goes on with is back `idle` under its node, as `restoreSessions` puts it back (one that was
running has the outcome `interrupted`), and `takeRestoredAgents()` hands those sub-agents, parents
first, to the first caller (an extension's `ChildSessionScope.adoptRestored`); a second caller
finds none. `restoredIdleSince(id)` says since when such a sub-agent had been idle, as stored (a
plain number lookup, still answered after the agent was claimed); it is undefined for any other
session and for one that was running when the process ended. A sub-agent that was still open when
the process ended and is not gone on with is closed as `lost` in its node (`lose`, the only way a
node becomes `lost`) and reads as `interrupted` as a session (the nearest state a session has): it
is not run again, since what it was doing is gone. If its report never reached the parent's
history, `Conversations.reopen` (host) appends an `agent-report` notice for it, read from the
sub-agent's stored history and with no task id, so the next prompt tells the model once. A
report counts as delivered when a notice in the history names the sub-agent's session (an
`agent-report`, or a `task-finished` whose task carries `agentSessionId`), never by the tool call
that started it, which a provider repeats; a conversation stored before the task carried its
session tells a failed sub-agent's end once more. A stream of the earlier form with a gap throws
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
from the agent channels, or from the stream of the earlier form) still have it. The loop uses it to tell the agent how full its context is.
`forgetLastTokens(id)` clears it on request, for when the history it described was replaced (a
summary): the next call reports its own. It is held in memory only, so a conversation reopened
before that call reads the stored, older numbers.

A `done` on the run feed has no `messages` (`EntryEvent` in `@sheavly/protocol`). Each prompt's
`done` would otherwise hold the whole history so far, and a stored channel would grow with the
square of a long conversation. The history comes from whoever ran the loop: the run's own `done`,
or `conversation.messages`.

Following only the main session needs none of this: the main run's own `streamAgent` stream
has only its events, and its sub-agents work in the background (shown by their session updates).
A client reads a conversation's channels through the subscription route.

## The run feed: events and items, in one order

A session's loop also makes **items** (a reply's text, the model's reasoning, a tool call with its
result; `ItemEvent` in `@sheavly/protocol/item/`). The channel writers hear the loop through one
ordered **run feed** (`RunFeed`, `run-feed.service.ts`): nothing in it is numbered, kept or
replayed. Each thing the loop tells the registry reaches it as a `FeedRecord` `{ sessionId,
messageId, at, event | item }`: `event` is an `EntryEvent` (`done` without its `messages`), `item`
an `ItemEvent`:

- `sessions.publish` (events) feeds it, stamping the record once with the time (`at`, read once
  for every listener) and the user message the session is associated with now (`messageId`). It
  throws for an unknown or released session, and `unpublishable_event` when something listens and
  the event cannot be copied (below).
- `sessions.publishItem({ sessionId, event })` feeds it with the user message the session is
  associated with now (`messageId`, undefined when there is none) and the time it was told. An item
  of an unknown or released session is dropped, where `publish` refuses an event: an event is what
  a run is made of and one that cannot be published fails it, but nothing waits for an item, so
  one that cannot be told must not fail the run or leave its tools running. With no listener an
  item is not even stamped.
- `sessions.subscribeRun(listener)` hears each record from then on and returns a function that
  stops it. There is no replay and nothing is kept: a record that happened before the subscription
  is not told. It is for the channel writers (`NodeChannelWriter`, `UsageChannelWriter`) and the
  host's own listeners only: a scoped view of the registry an extension is given has no
  `subscribeRun` and no `publish*`.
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
- An item is told to the feed alone: it is no session update, and does not count as the session's
  last tokens.
- A listener that throws is isolated as the others are: it reaches neither the publisher nor the
  other listeners, and its error is rethrown on its own as an uncaught error. Every listener is
  handed one frozen copy of the record: a tool call's item holds the call's input,
  the reasoning state and the artifacts, which are the run's own objects (the history's and the
  next model call's), and a listener must not be able to change them. The copy is made only when
  something listens: the loop publishes an item for each chunk and tool, so with no listener
  nothing is copied. A copy that cannot be made (a function or symbol in a tool's input or
  artifacts, or nesting too deep) degrades the record: a tool call item is tried without its
  input, then also without its result, then as its header alone; reasoning without its state. What
  is left out is marked `omitted` with an unknown size (at least 1), so the stored and served item
  shows it. An event that cannot be copied is degraded too: the properties that cannot be copied
  are left out of it, and every listener, the channel writer among them, still hears the record.
  An event whose **required** part cannot be copied (what remains is not an event the protocol's
  schema accepts) is refused instead: `publish` throws a `SessionError` with reason
  `unpublishable_event` and the session's id, before anything is queued, so no listener hears
  it and a later publish is delivered normally. The run fails loudly rather than go on with an
  event no one stored. With no listener nothing is copied, so nothing throws.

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
  (`ITEM_CHANNEL_FORMAT`). The writer continues the channel of an agent a reopen goes on with
  (`NodeChannelStorage.resumedAgents`, read by `NodeChannelWriter.readStoredAgents`): no second
  `opened`, and the next entry follows the newest stored. It reads the form back only to refuse a
  channel it cannot go on from (one of a form it does not know). Reading where a channel stands
  also looks through its last `RESUMED_TAIL_ENTRIES` entries for the agent its newest `opened` or
  `updated` entry holds (`ResumedAgentChannel.node`), so a reopen compares with the channel's own
  last state (`restoredAgentChange`) and a second reopen writes nothing even with no stored tree;
  an agent that spoke more than that since its last update is not found and gets one spare
  `updated`. A node `NodeRegistry.restore` put back under its stored id (`restoredIds()`) with no
  entry in `resumedAgents` is refused: nothing is written, the failure is told once and the
  channel is broken, never opened a second time. A brand-new node opens normally. With the tree
  channel absent the tree writer has nothing to compare with and writes the nodes as new.
- **A completed item is one `item` entry**, with the `messageId` the registry published it with,
  numbered as every entry of the channel is and written through the same chain, so a failed write
  ends the channel as for any entry. The live window is told first, then the entry is made: the
  order stored is the order told (items are published at the moment they happen, and events as the
  loop releases them). The entry is made by `itemEntry` (`item-entry.utils.ts`): an item that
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
  The loop still publishes them (the hooks, the replay and the workbook use them), and the writer
  still hears them and skips them (`isReplacedByItem`); a stored channel of the
  earlier form holds them, which the migration reads. Every other event is stored as an `event`
  entry, and one too large for an entry as an `event_omitted` marker that holds its type, its
  `seq` and its size.
- **A channel with no `closed` entry of a form this release does not know** (`closeLost`) is data of
  a newer release: it is left as it is and listed in `unsupported`, where one of a form it knows,
  or of the earlier one, is closed as `lost`. `closeLost` skips the channels it is given in `keep`:
  the agents the reopen goes on with.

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
