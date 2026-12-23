# The wire model: nodes, channels and subscriptions

How a front end follows a conversation's agents, commands and services. The decision is
[#438](https://github.com/Sheavly/harness/issues/438); this page is its specification. **The
schemas are built** and described in [the contract](contract.md#the-wire-models-schemas), and one
route serves the node channels, the tree channel, the usage channel, the views channel and a command's output
(`QUERY /conversations/{id}/subscribe`, see "What is built of subscriptions" below). The client
has subscription helpers over it and the terminal's chat reads the channels; an agent's channel is
in the item form ([the item lifecycle](contract.md#the-item-lifecycle)). The old
route that served the single combined stream is gone, and so are its types: `StreamEntry` and the
session, task, approval and queue updates are no longer in the contract. What was stored as an old
stream (`stream.jsonl`) is read only by the format steps that move it, through a schema that
lives in `@sheavly/runtime` (`legacyStreamEntrySchema`, in
`format-steps/stream-to-channels/stream-form-entry.validator`), is not part of the wire contract
and goes with the migration.

**Historical:** the sections "What exists today" (its account of the old stream), "The earlier
form's entries", "Where each current entry goes", "Who changes" and "What this changes" record how
the model was decided and built; the rest describes the model as it is.
Where this page and a schema differ, implement against the schema and treat the difference as a
defect in one of the two, to fix.

## What exists today

_Historical: this section was written while the old stream was being replaced; the bullets about
the old stream, the session/task split and the cost of the stream describe what there was._

- A conversation **has no combined stream** now: the run goes to the run feed, which the channel
  writers and in-process observers hear, and each node's channel and the tree and usage channels
  are the record. Until the stream was removed it was one sequence of stream entries with one `seq`
  for the whole tree (`seq` 0, 1, 2, … with no gaps), whose `kind` was `event`, `update`,
  `approval`, `task` or `queue`; its stored file is read only through the legacy schema in
  `@sheavly/core`.
- A client reads the channels through the subscription route.
- A sub-agent is both a **session** (the loop's view) and a **task** (the registry of background
  work), joined only by the tool call id: the task's `callId` equals the session's
  `startedByCall`. A command or service is a task alone. A task is one `TaskInfo` with optional
  fields for the different kinds, and its statuses are `running`, `completed`, `failed` and
  `cancelled`. Nothing records work lost when a server stops.
- No route lists tasks. A task's complete output is kept (`outputLog`, and the output store's
  byte-ranged `read`), but only a bounded preview travelled on the old stream; the subscribe route serves
  the complete output as its node's channel (see "Command and service channels"). A node is
  cancelled, and the main agent messaged, by node (see "Commands").
- `POST /conversations/{id}/prompts` answers at once and never with a stream: with `PromptSent`,
  the agent node that carries the run and the message a started prompt became; what the prompt does
  arrives on the tree and the node's channel. (The issue that started this design
  described an older shape, so #429 was narrower than its title.)

What the combined stream cost (the reason for the change): a front end that wants one sub-agent filters the whole tree's firehose; it cannot
follow a command without reading the disk; two registries describe one thing; and the stored
stream and its replay grow with everything. The protocol is not frozen yet (see "Version" in
[the contract](contract.md#version)), so this is the cheapest moment to change the shape, and
compatibility is not a constraint.

## Vocabulary

- **Node**: one unit of work in a conversation: the main agent, a sub-agent, a command, a service,
  or a kind an extension contributes.
- **Channel**: a node's own append-only log of what happened, in one envelope.
- **Tree channel**: the one channel of a conversation that holds the nodes' lifecycle, the
  pending approvals and the conversation's own notices. A sidebar, a conversations list and a
  notification read only this.
- **Cursor**: a position in one channel. It is opaque to a client, which only stores the last one
  it saw and sends it back.

## Nodes

Every node, of any kind, has the same common fields: an `id`, a `parent` (none for the root), a
`kind`, a `title`, a `state`, its times, and a link to the tool call that spawned it. The parent's
result entry for that call carries the child's node id, since the child does not exist yet when
the call starts, so the two are joined from both sides. `task_running` carries that node id
(`nodeId`) next to its `TaskInfo`, whose `id` is only the task's counter, and a sub-agent's task
carries the session it runs (`TaskInfo.agentSessionId`). The node id is the node's address in the
tree; the session id is the key that stays the same when a conversation is reopened, so it names a
task's agent without the tool call id, which a provider repeats. `nodeId` is optional in the schema
only so that a stream stored before it existed still reads.

**Node ids.** An id the node registry mints is the letter of the node's kind and a number: `a1` for
an agent, `c4` for a command, `s5` for a service, `x6` for a kind an extension adds. The number is
one counter for the conversation, shared by every kind, that starts at 1 and only goes up, so an id
is never taken again once its node has been released or its conversation reopened. The id is short
so a model can write it. The letter is for a reader and nothing branches on it: the node's `kind`
is its kind. Only `node-id.utils` builds or reads the form. An id stored before ids were short (a
lowercase UUID) is still a node id, and is only not read as a counter. An id is unique within its
conversation, not across conversations.

- **Kinds.** `agent`, `command` and `service` are built in. An extension can contribute kinds named
  `<extension>.<name>`. Such a node has, beside the common fields, the `version` of its `data`
  shape, the `data` (JSON its extension's schema checked, at most 16 KiB) and a `text` fallback of
  1 to 2,000 characters, which a front end that does not know the kind renders it from. It is on
  the tree channel like an agent, and has a channel of its own: `opened`, each entry its
  extension wrote (`{ channel, cursor, at, type, version, data, text }` with a `type` of the form
  `<extension>.<name>`, numbered after `opened`, so it can never be `opened`, `closed` or another
  built-in type) and `closed`. An extension writes at most 1,000 entries and 1 MiB on one
  node's channel, and at most 20,000 entries and 32 MiB in a conversation over its life, released
  nodes included; the host writes `opened` and `closed`. The tree carries the node's `data` whole:
  a change whose node would not fit one tree entry is refused before it is made, so a client never
  reads a node of an extension's kind with its `data` cut. How a kind is declared, registered, set
  and rendered is [its own specification](../../extension/docs/node-kinds.md).
- **States.** `running`, `idle` (agents only: between prompts, open for the next), and the terminal
  states `completed`, `failed`, `cancelled` and `lost`. The set is the same for every kind: an
  extension cannot add a state, because every front end has to understand state. It can add
  status text.
- **`lost`** is new. When a conversation is reopened, each node that never reached a terminal
  state because the server stopped, and that the reopen does not go on with (a command, a service,
  an agent it cannot revive), is closed as `lost` (see "A restart" below). The main agent and the
  sub-agents that were open are not lost: they come back `idle` under their node.

The lifecycle as a state machine is written in the `sheavly` skill's state-machines guide.

## Channels

Each node has one channel. Every entry has the same envelope:

```
{ channel, cursor, at, order?, type, ... }
```

- `channel` names the node's channel; `at` is when the entry was written (epoch milliseconds,
  like `timestampSchema`); `type` says what the rest of the entry holds. `order`, when present, is
  the entry's place in its conversation's write order (see "Ordering"): optional, and on durable
  entries only.
- **The cursor is defined by the channel**, and a client never builds one. It is opaque text with
  its kind in the first letter, so a client keeps it whole and sends it back, and a cursor of the
  wrong kind for its channel can be told apart. Two kinds exist: `s` and a gapless position
  (`s0`, `s1`, `s2`, …) for agent channels and the tree channel, and `b` and a **byte offset**
  (`b0`, `b4096`) into the output for command and service channels, so a client that asks for
  "from here" gets the bytes after it and no re-framing. A kind an extension adds chooses one of
  the two. At most fifteen digits, so the number is exact when it is read back.
- **Every channel starts with `opened` and ends with `closed`.** `closed` carries the node's final
  state, its outcome and, for a command, its exit code. A channel with no `closed` entry belongs to
  a node that is still running, or, in a conversation that is not live, to one that was lost. The
  schema cannot know a node's kind from its channel's entries, so the registry holds what it
  cannot: an outcome only on an agent's `closed`, an exit code only on a command's or service's,
  none on `lost`, and a cancelled idle agent closed with the outcome `interrupted`.
- **The causal link.** A child's `opened` entry records the parent's cursor at the moment the
  child was spawned, so a front end can place the child's channel in the parent's without a shared
  clock or a shared counter. The stored channels name the newest parent entry the store holds when
  the child's entry is written, which is the same entry unless a write of the parent's failed.

### The conversation's own channels

Besides each node's, the conversation has channels of its own, named by a fixed word that no node
may have and no extension may take (`CONVERSATION_CHANNEL_NAMES`: the tree, usage and views). Each
numbers its entries (`s0`, `s1`, …), and has a **view** a subscriber can start from: `from:
snapshot` gives the view as it stands with the cursor it covers, then the entries after it. A new
one is one more name in that list, with its parts in `conversationChannelTable()` (an `opened`
and a `closed` entry of its own, the schema of its entries, which `conversationEntrySchema` reads,
the schema of its snapshot and its fold; the table is typed `satisfies
Record<ConversationChannelName, …>`, so a name without them does not compile, and
`conversation-channel-parts.test.ts` holds each part to its channel and to the frames of a
subscription), its view (`ConversationSnapshot`) and a writer added to the harness's
`ConversationChannels`. That a client folds with the fold, and that a host writes both boundary
entries, is not checked there. The host serves it from there by name, with no branch of its own in
the subscription code; what only one channel has (the tree's approvals, `approvals` on a subscribe
request) stays that channel's own.

### The tree channel

It carries three things, each with the node's id:

- the lifecycle of every node: opened, state changes, a change of its status text or model, closed;
- every approval a node's tool asks for, and its answer or cancellation. **Approvals live on the
  tree channel only**, with the id of the node that asked, so one subscription is enough to know
  that anything waits for the user;
- the conversation's own notices: its queue, a storage failure and an extension's own events.

A subscriber can ask for a **snapshot**: the nodes and pending approvals as they stand, with the
cursor to continue from, then the entries after it. A sidebar needs no more than this. A client
asks for it with `from: snapshot` (below); it is a view, not an entry of the channel's log, and
it holds together: each node once, each parent among the nodes, each approval once and asked by a
node in it. The tree channel is as sensitive as today's stream: an approval request carries the full command
and its concerns, so a read-only subscriber sees them too.

### The usage channel

What the conversation's model calls have used, per node and in total, so a front end asks the
backend and never counts. It carries one entry besides its opening and closing: `node_usage`, a
node's usage changed (a model call reported, or a turn ended with none), holding the node's figures
and the conversation's total **as they now are, not what was added**. A client replaces what it
holds, an entry told twice does no harm, and nothing is summed on the client. This channel and
`GET /conversations/{id}/usage` are the only place usage comes from: the conversation's details
carry none, and the terminal's status line shows what they say.

- A node's figures are its calls, its input, output, cache read and cache write tokens, its
  estimated cost (summed from the cost each call's usage event carries, which is the model's
  configured rate; a call that reported tokens but had no price is `unpricedCalls`, one that
  reported none is `missingUsageCalls`) and `incomplete` when a turn ended with no usage reported.
  A provider's numbers are its own: tokens that are negative, not whole or more cached than sent
  count as tokens it did not report, a cost that is not a finite amount as no price, and a sum is
  held at the largest integer a figure may hold, so none can put a figure on the channel that its
  schema would refuse. An agent's record also says how full its context was at its last call that counts (`context`: used,
  cached, window); a call that wrote a summary is in the figures and not in the context. Before
  its first call the main agent's record may hold the `window` alone (`calls` 0, no `used`): the
  window the server will use for the call, the model's own or the backend's override, which only
  the server knows. A client must not read it as a call, and must not read the missing `used` as
  an empty context; the first call's record replaces it, and a model switch before then replaces
  the window.
- A **snapshot** (`from: snapshot`) is the total and the record of each node that has made a call
  (and the main agent's window-only record),
  with the cursor to continue from. Each node is in it once, and at most `MAX_TREE_NODES` are: past
  that the records of the oldest nodes that are not open are dropped, and their calls stay in the
  total. An entry that drops some says so (`evicted`, the ids, left out when there are none), and a
  client drops them too, so a snapshot and the entries after it still give what every entry does. A
  node whose record was dropped and that calls again starts a new record, of the calls since; the
  total is not affected.
- Nodes are recorded as they make calls and stored, so a reopened conversation keeps what its
  earlier nodes used and its total still covers them; each record stays under the id of the node it
  was made for. A conversation stored before this channel existed opens a new one whose first
  entry says so (`earlierUncounted`): it counts from then, and its total is `incomplete` from the
  first snapshot on, a lower bound, rather than a zero that reads as complete. What a call made
  while a write was failing, or just before a crash, would have added is not on the channel
  either: it holds what was written, and a reopen goes on from that.

### The views channel

What a UI draws that is not a node's card or a message: keyed, owned trees of catalogue components
(the `view/` module, [the view catalogue](view.md); the design is
[the UI framework](../../../docs/ui-framework.md), §5). A view is **state, not a message**: a late
or reconnecting UI needs the views as they stand, and a stored conversation must replay what was
shown. Its entries are `view_put`, `view_patch`, `view_removed`, and the channel's `opened` (which
carries the catalogue version the views after it are written with) and `closed`. The `views`
channel is the third of the conversation's own, a name no extension may take.

- A view is `{ owner, key, kind?, surface, anchor?, title?, ttl?, data?, rev, root }`. The owner is
  an extension by name or the harness (`{ by: 'extension', extension }` or `{ by: 'harness' }`); a
  view is the owner's and a key is the owner's own. `surface` is `transcript`, `status`, `panel` or
  `notification` (a prompt is another issue's request, never a view); a panel and a notification
  have a one-line `title`, and only a notification has a `ttl` (1,000 to 60,000 ms). `data` (at most
  16,384 bytes and 32 levels deep) is for an override that draws the view its own way, and nothing
  needs it; its size, then its depth by a walk without recursion, are checked before the recursive
  JSON parse (`isJsonWithinBounds`, which every JSON field of the catalogue shares), and one past either is `too_big`. `root` is a catalogue
  component within the view bounds (48 KiB, depth 8, 500 components, unique ids), or a component
  of a type this version does not know where a container holds components, kept as an opaque node
  (its `type`, `id`, `alt`, `fallback` and `children`; every other prop dropped, so a newer
  writer's view is held and degraded by the runtime, not refused: [view.md](view.md#opaque-components-a-type-this-version-does-not-know));
  it is parsed by `validateWireView` (size, then an iterative walk) before the recursive component
  schema, so a hostile
  `root` or `data` of plain JSON never reaches a recursive parse. A value that is not plain JSON
  (an object whose getter or Proxy throws, say) can only come from code in the same process, which
  the registry trusts, and its own error then propagates. An entry is at most `MAX_CHANNEL_ENTRY_CHARS`,
  and a root of 48 KiB plus `data` of 16 KiB can pass that, so the **combined** size is what is
  bounded, not each part alone: a writer admits a change only when the `view_put` of the view it
  makes, measured at the widest stamp an entry can have (`viewPutEntryChars`), is at most the
  entry cap less `VIEW_PUT_MARGIN_CHARS` (`fitsViewPutAdmission`), because any later put, a run of
  patches merged into one included, must fit. A reader still refuses an entry over the cap.
- **`view_put`** is the view as it is now, whole, with its `rev` and the `order` of its write (which
  it must carry). It is written when a view first appears, when its owner puts it again, and
  when a run of changes is better written whole than as a patch. **`view_patch`** is up to 50
  operations by component id on the revision before it: `replace` swaps a component for another,
  `append` adds components to a `stack`, `section` or `list`, rows to a `table` or lines to a
  `log`, and `remove` takes a component out of a list or a row out of a table. A `replace` may
  change a component's type and its `id` to one no other component has (the result is checked
  whole). An `append` to a `tree` is not defined: `tree` is an extended component, not in the core
  wire. An operation names a
  component only where a component may sit, never any other JSON (an action's payload may hold an
  `id` of its own). **`view_removed`** says why a view left: `removed`, `expired` (a notification
  past its `ttl`), `owner-stopped` or `conversation-closed`.
- `rev` rises by one for each entry written for a view, so a holder applies a patch only on `rev`
  = held + 1, and a put of any higher `rev`. Anything else is a **refusal** that tells it to ask
  again from the snapshot (`stale`, `out_of_order`, `unknown_view`); a refusal about the change
  itself (an id that is not there or is ambiguous, an `append` to a component that takes no such
  item, a `remove` of the root, a result that breaks a bound or reuses an id) is not one a snapshot
  would cure.
- A **snapshot** (`from: snapshot`) is every live view, in the order each was first placed:
  `{ ...header, rev, root, placedAt }`, at most 256. `placedAt` is the `order` of the view's first
  put and never changes, so a view keeps its place in the transcript however often it is updated.
  Each view (owner and key) is in it once.
- **`applyViewEntry({ views, entry })`** is the one rule from entries to views, as `applyUsageEntry`
  is for usage: pure, with no clock, used by the runtime, a client, a replay and the tests. It
  returns the new views or a refusal (a code, a path, `resync`, and for a broken bound the issues,
  never a value) and leaves the views it was given as they were. It checks the **result**: ids unique,
  depth, count and size, so what the writer refused before writing no reader accepts after. An
  `opened` entry starts from no views and `closed` ends with none. A snapshot followed by the entries
  after its cursor gives the same views as every entry from the start.
- The runtime's `ViewsRegistry` is the writer: it checks each change with these same rules before
  anything is written (a refused change writes nothing and the view keeps its last good state),
  **coalesces** a view's writes to at most one entry per 100 ms (a view's first change in a quiet
  period is written at once, what follows in the window is merged and written when it ends, so the
  final state is always written and a caller never waits), counts **budgets** on the entries written
  (20,000 entries and 32 MiB per owner per conversation; at most 32 live views per owner and 256 per
  conversation; the harness owner is budgeted like any other), removes a notification as `expired`
  at its `ttl`, and stores the channel like the others. A snapshot request writes what a view is
  owed first and starts its window again, so the snapshot's `rev` matches the entries that follow:
  that is at most one extra entry per view that has changes owed, none otherwise, so the extra
  writes are the owner's changes, counted against its budget, and "one entry per 100 ms" holds
  between snapshots. It writes no `closed` entry when a conversation closes, so a reopened
  conversation shows the views it showed.

### Agent channels

An agent channel carries the loop's events as **items** with an id and a lifecycle: `started`,
`delta` and `completed`. The durable log holds the completed items. Deltas are live only, and a
late subscriber gets the completed items plus a snapshot of the item in progress.

That is the principle, and it is what a channel written now holds (**the item form**, below; the
design and the record of how it was built are in [the item model](item-model.md)). A channel
written by an older release (no `format` on its `opened` entry) holds the loop's events wrapped in
the per-channel envelope, as the next paragraph describes; the writer no longer writes that form.
A conversation reopened by a release that stores items has its agent channels of that
form moved to the item form, once; a channel that cannot be read stays in the earlier form, and a
reader of either form reads it as it is. `reasoning_activity`, `model_connection` and `run_state`
stay stored entries in both forms.

**The earlier form's entries** (what releases before the item form wrote and the writer no longer
writes: a stored channel of it is migrated, or read as it is). An agent's channel holds its lifecycle (`opened`, `updated`,
`closed`), where each run starts (`run_started`) and one entry that wraps a loop event, `event`: the event as the old stream carried it (its
own `seq`, which counts the session's events and is not the channel's cursor, and `done` without its
`messages`), with the originating `messageId` where the old stream's entry had one, under the channel's
own cursor and `at`. It is one entry type, not one for each of the 24 loop events: the event keeps
its own `type`. Every loop event but `storage_failed` and `extension_event` is one
(`TREE_ONLY_EVENT_TYPES`, which stay on the tree channel); a test over the event union fails when a
loop event is added without deciding which it is.

- **A run's start is on the agent's channel.** Each run of the main agent starts with a
  `run_started` entry, before the run's events and its `done`, so a client that follows only that
  channel reads `run_started`, the run's events, `done`, and again for the next run, in one order (a
  cursor of another channel orders nothing against this one). Its `cause` is `prompt` (a user's
  prompt, sent directly or started from the queue) or `wake` (the run the conversation starts itself
  to deliver finished background work); its `messageId` is the user message the run answers, which
  for a wake is the one it goes on from. A wake with no such message yet (a reopened conversation's
  first run, before any prompt in this process) writes none. A prompt's entry holds the prompt's
  `text` as the user wrote it, at most `MAX_QUEUED_LINE_CHARS` and shorter when its JSON would not
  fit a stored entry (so it can be a shorter prefix than the tree channel's `prompt_started`
  holds); a wake's has none. A prompt with files also holds their `attachments` (references with
  their name, type and size, never bytes; the text of a prompt of only files is empty), or
  `attachmentsOmitted` when even without its text the entry would not fit: the user message in the
  history has them.

  A sub-agent's channel holds its one run, and it begins with the task it was asked as that run's
  start: a `prompt` `run_started` after `opened` and before any item or event (an `updated` entry
  of the node may come between `opened` and it), whose `text` is the task as the agent that started
  it wrote it (cut as a prompt's is) and whose `messageId` is the history message that holds the
  task. A client that follows only a sub-agent's channel reads what
  it was asked and what it did with no other channel. The entry is a record: the model is sent the
  task through the sub-agent's history, once. A sub-agent that ends at once has its task and its
  `closed`. A sub-agent's channel stored by an older release has no such entry: it is read as it
  is, and a client shows that run without its task (it may take the task from the `task` input of
  the call that started the sub-agent, on the parent's channel).

  The text is untrusted like any text a channel carries: a main agent's is what the user typed, and
  a sub-agent's is what a model, or an extension that started it, wrote. The schema allows the entry
  on any agent's channel, numbered after `opened`: a command's or a service's channel counts bytes,
  and the conversation's own channels have no such entry.

- **An event too large to store** (a store keeps an entry of `MAX_CHANNEL_ENTRY_CHARS`, 64 KiB of
  JSON, and refuses a longer one) is stored as `event_omitted`: the event's `eventType`, its `seq`
  and its `size` in characters, never its content. An event of one tool call (`tool_call_started`,
  `tool_result`, `task_running`) also keeps that call's header, `call`: its `id` and tool `name`, each
  at most `MAX_OMITTED_CALL_CHARS` (200) characters, so a reader that follows only the channel can
  still end the call's step. A name over the bound is cut; an id is never cut (a cut id would match
  another call), so an id that is empty, over the bound or not well formed leaves the entry with no
  `call`, and an event of several calls (`tool_batch`) or of none has none either. The whole
  event is stored nowhere: the old stream that held it is no longer written.
- **Streamed text is merged.** Stored one delta at a time, text costs about 16 times its size in
  entries (a line's envelope outweighs a few words), so adjacent `text_delta` events of one session
  are stored as one `event` entry: the first delta's, with the text of all of them in order and
  `lastSeq`, the `seq` of the last delta in it. A reader that follows a session by `seq` knows
  what it has from `lastSeq`. Only a text delta is merged, and a merged entry holds at most 8,192
  characters of text (a longer stream is several entries). A single delta too large for an entry is
  an omitted event like any other, so its text is then not stored (it was in the combined stream
  until that was removed).
- **A run's end comes before the channel's.** The loop ends a sub-agent's session just before it
  sends the run's `done`, so the node's `closed` entry is held for that `done` (for the rest of the
  step at most) and the channel ends with `done`, then `closed`. An event that comes after the
  channel closed is not stored: `closed` says how the node ended.
- **A channel that cannot be written takes no more.** At its limit, on a disk that fails, or for an
  event JSON cannot write, a channel stops where it is and its subscribers are told it failed; the
  writer reports its first failure once, and the run goes on: a record that is missing an entry is
  never read as whole. A reopened conversation closes it as
  `lost`, or, for an agent's channel it goes on with, does not write to it and tells the failure
  once. (The combined stream used to have everything; nothing writes it now.)

**The item form.** An agent's channel that the harness begins now says so on its `opened` entry
(`format`, below) and stores one `item` entry for each completed item, in the order the items
completed, with the originating `messageId`. It does not store the events the items replace:
`text_delta`, `reasoning`, `tool_call_started`, `tool_batch`, `tool_result` and `task_running`
(the loop still publishes them, and the channel writer hears them on the run feed and does not
store them). Every other event of the earlier form is stored as it was (`usage`, `turn_end`, `done`, `reasoning_activity`, `model_connection`, `run_state`,
`message_received`, `task_completed`, the notices, `run_failed` and the rest), as is `run_started`.
Entries are told in the order the writer heard them: an item is told at the moment it completes,
and an event as the run feed releases it, so a message comes before the `usage` of its model call, a
tool before the `turn_end` of its turn when it settles first, and every item before the run's
`done`. A tool item holds its call and its result, or the task and node it launched, in one entry;
a reasoning item arrives whole. What is only live (a message's text as it streams, a tool's start)
is told as `live` frames and is not stored, so a crash loses the reply that was open, and a tool
call still running when the server stops leaves no entry either: its item is stored when it
completes.

- **An item too large for an entry** keeps its header and drops what is large, each marked omitted
  with its size: a tool item keeps its `id`, `callId`, `name`, `description`, `turn`, `reason` and
  `task`, and drops its `result` (`omitted.result`) and, if it is still too large, its `input`
  (`omitted.input`); a reasoning item drops its replay state (`omitted`). A message never reaches
  the limit. The header's fields are cut to their bounds in the stored form, at a code point, and a
  `callId` that is empty or over its bound is left out, so an item with an over-long header is
  stored, not refused. A call that launched a task has no result to drop, so when it is still too
  large the task's `info.output` (its last 2,048 characters), then its `command`, `error`,
  `description` and `reason` (and its output log's `reason`), each cut to its first 1,024
  characters at a code point, are kept as previews, one after the other, until the entry fits: the
  schema has no marker for a cut task, and the complete output is in the task's output log. The
  call's id inside the task is left out when over its bound, like the item's own. A value JSON
  cannot hold in a result's artifacts or an input (a BigInt) cannot be measured, so that form is
  taken as too large and the value is dropped like a large one, its size then the length of the
  result's text, or 1. An item that still cannot be stored, which is only one the item schema
  refuses, ends the channel, as any entry that cannot be written does.
- **The item schemas.** The contract defines the item and its entry:

- **An item** (`Item`) is a `message` (its `text`, at most `MAX_ITEM_TEXT_CHARS`, 8,192 UTF-16 code
  units, never cut inside a surrogate pair), a `reasoning` (the opaque replay state, `item`, or
  `omitted`, its size, when it was left out) or a `tool_call` (the call's `name`, `description`,
  `turn` and `input`, and what became of it: a `result`, as a `tool_result` event carries it, or a
  `task` and the node it launched, as `task_running` does, never both; `omitted` says the size of an
  `input` or a `result` that was left out). Each has an `id` (`ItemId`, a lowercase UUID, never a
  provider's id) and a `reason`: `completed`, `interrupted` or `failed`. A tool call's `callId` is
  the provider's id, at most `MAX_OMITTED_CALL_CHARS` (200) characters and left out when longer,
  never cut; its `name` is held to the same bound and its `description` to
  `MAX_ITEM_DESCRIPTION_CHARS` (300), because a provider controls them. The other fields (a tool's
  `input` and `result`, a launched task, the replay state) have no bound of their own, as the
  events they come from have none: the bound of a stored item is the store's entry limit, and of a
  frame the client's limit on a frame. An item does not hold what it says it left out, and a
  reasoning item is its state or its `omitted` size, never both. Text is untrusted: it is not
  cleaned of control characters or escape sequences, and a reader that prints it escapes it.
- **The `item` entry** is one completed item under the channel's own cursor, numbered after
  `opened`, with the originating `messageId` where there is one. It is a member of `ChannelEntry`.
- **`ItemEvent`** is what an item says as it happens: `item_started` (the item's id and kind, and
  for a tool call its header, never its `input`), `item_delta` (a message's text added, with the
  `offset` in UTF-16 code units of the item's text before it) and `item_completed` (the item). It
  is a union of its own: it is not a loop event, an entry of the old stream or a member of
  `ChannelEntry`.
- **`format`** on a node's `opened` entry names the form the channel's entries are in:
  `ITEM_CHANNEL_FORMAT` (1), the item form, which stores one `item` entry for each completed item in
  place of the events the items replace. It is absent in the earlier form, so a channel written
  before it existed reads as it did until its conversation is reopened, which moves it to the item
  form (the migration keeps the original apart from the channels). The schema accepts only the forms this release knows, so the
  `opened` entry of a channel in a form it does not know fails the strict parse, and a subscription
  serves that channel as `failed`: a release refuses a newer form and never reads it as another.

A subscription to an agent's channel from `start`, a cursor, `tail` or `now` reads them as it reads
any channel's entries.

### Command and service channels

Their entries are output: text with the byte offset it starts at, and the `opened` and `closed`
entries around them. A bounded preview still rides in the node's lifecycle entries on the tree
channel, as `TaskInfo.output` does today, but the complete output is read by subscribing to the
channel (#428, built).

**The output is made, not stored in the channel.** The stored channel is `opened` and `closed`. The
host reads the output log the node kept (the reference is in the `opened` entry's `outputLog`) and
sends it as `output` entries between them, so no byte is stored twice. A command whose output was
not stored (past the log count, or storage failing when it started) has a channel with no output
entries and no `output` on its `closed` entry.

**Chunk encoding: UTF-8 text in a JSON string, cut between characters.** The output store holds
text (its writer takes strings and encodes them as UTF-8), so the output is always whole
characters, and an entry's `text` is a string: no base64, which would cost a third more and be
unreadable for what is text, and no character split between two entries. An entry holds at most
16 KiB of bytes (`MAX_OUTPUT_CHUNK_BYTES`, counted in bytes: a character is up to four), is never
empty and holds no lone surrogate. Its `offset` is the byte offset of its first byte and its cursor
is the offset after it (`b<offset + bytes>`), so a client that keeps the last cursor it saw and
sends it back asks for the bytes after it, and the next entry starts where the last ended. A reader
that starts at an offset inside a character moves forward to the next one, which is why `offset`
is a field and not only the cursor. An entry is not stored, so it is not held to the stored-entry
cap: a chunk of control characters is up to six times its size as JSON, which a subscription
counts against what a conversation may hold. Its `at` is not when a byte was printed, which the
output store does not keep: for live output it is when its first bytes were stored (also for what
was stored while the history was being read), and for the
history of a node that has ended it is when the node ended, so no output entry is later than the
`closed` entry that follows it (for a running node's history it is the time of the read).

- **Positions.** `start`: `opened`, all the output, then `closed` once the node has ended. A
  cursor `b<n>`: the bytes from `n`, never `opened` again; one past the end is
  `cursor_out_of_range`. `tail:<n>`: the last `n` bytes, with `opened` only when they reach the
  first. `now`: a `head` frame at the size the output stands, then what comes. Every position but
  `now` ends its history with the `replayed` frame (after `closed` when the node has ended).
- **History is bounded as any history is.** What a request reads is charged to its 8 MiB and to the
  conversation's pool, so a `start` on an output too large for a request is refused (`bad_request`),
  never cut: the client asks from a cursor or a tail. A read that could not fit even as the cheapest
  text (three bytes to a character of JSON) is refused before it reads anything, and any other that
  outgrows the budget after reading up to it, giving back what it held. A read the output store
  fails is `storage_failed`. **History is not paged**: a
  position more than about 8 MiB behind the end of the output cannot be resumed from in one
  request, so a client that fell that far behind (a cut-off client of a fast command) can only ask
  for a tail, which skips bytes, and the complete output of a larger log is not readable through
  this route yet. Serving history in pages, paced to the consumer, is not built.
- **Live output is pushed, and joined by offset.** The capture tells the subscription each chunk
  once it is stored; the subscription follows before it reads, as for any channel, so what is
  stored while the history is read is told and kept. Where the read ended is the join: a chunk
  wholly before it is dropped, one that overlaps it is cut at that byte, one that starts after it
  is sent whole, and one that starts beyond a gap cuts the channel off (`cut_off`: the client
  resumes from its cursor and reads what lies between). The bytes decide, not how the store and
  the capture cut the output, so none is missed or sent twice. What the capture tells while the
  history is read is kept, up to 1,000 chunks and 1 MiB for a channel (not counted against the
  pool); past that the channel is cut off when the history is joined, and the client reads the
  rest from the store. After an `end` no more frames of the channel follow.
- **Batched for at most 100 ms** (`OUTPUT_BATCH_MS`): what is stored within the window goes out as
  one entry, or at once when it is a whole 16 KiB, so a command that prints a character at a time is
  not a frame for each, and a client sees it at most that late.
- **`closed` comes after all of the output and stands where it ends**, with the exit code and
  `output: { status, reason? }`: `complete`, or `incomplete` with what was lost (a limit, a failed
  write, a stalled disk), so what was served is a prefix and never presented as all of it. A node
  that was lost has no size of its own, so its `closed` is served at the end of the output it
  printed, never at 0: a channel's offset does not go back. It has no `output` either: that its
  state is `lost` is what says the end of the output may be missing. If the disk stalled while the
  log was closing, `incomplete` says so and a late chunk may follow the node's end unsent.
- **Each subscription does its own work.** Every follower of a command counts, encodes and
  serializes what the command prints for itself, so a conversation's 64 subscriptions to one command
  that prints fast cost about 64 times that of one, on the server's one thread. There is no rate
  limit (see the API's security notes); sharing that work between followers is not built.
- **A consumer that does not keep up is cut off**, as on any channel: the frames that waited are
  dropped and the client resumes from the cursor of the last frame it got, which reads the rest
  from the store.

## Subscriptions

One endpoint, `QUERY /conversations/{id}/subscribe`. Its body is a list of channels and where to
start in each:

```
{ subscriptions: [ { channel, from }, ... ], approvals?: boolean, ui?: AttachedUiCapabilities }
```

`from` is `start`, `now`, `tail:<n>`, a cursor the client was given, or, for a channel of the
conversation itself (the tree, usage, views) only, `snapshot` (see above). `tail:<n>` is the last `n` entries of a sequence channel and the
last `n` bytes of a byte-offset channel. The response is a stream of server-sent events, and
each frame is one envelope: it carries its **channel and its cursor**, except the `live` frame,
which has no cursor. A closed channel delivers what remains and then completes. A slow consumer is
cut off per channel and resumes from its cursor.

A stream has six kinds of frame, each a JSON `data` with no `id` (`SubscribeFrame`):

- **`entry`**: one entry of a channel, as it is stored (`opened`, an agent's `updated`, `closed`,
  as `ChannelEntry` says; on the tree channel, `TreeChannelEntry`). Its own `channel` and `cursor`
  are the frame's.
- **`snapshot`** (`TreeSnapshot`, `UsageSnapshot` or `ViewsSnapshot`): for `from: snapshot` on a channel of the
  conversation itself, its view as it stands, sent first, with the cursor of the entry it covers up
  to; the entries after that cursor follow. `applyTreeEntry`, `applyUsageEntry` and `applyViewEntry` are the rules from
  entries to a view, so a client that starts from a snapshot and one that replays every entry from
  the start end with the same one.
- **`head`** (`ChannelHeadFrame`): where a channel stood when a subscription at `now` opened,
  the cursor of its newest entry, sent first, once per such channel. A client that hears no entry
  before the connection drops still has a cursor to resume after, and misses nothing written
  meanwhile. It is not an entry of the channel's log.
- **`replayed`** (`ChannelReplayedFrame`): where the replay of a channel ended, `{ type:
'replayed', channel, cursor? }`. It is sent once for every channel whose position replays
  history (`start`, a cursor or `tail:<n>`), after the last entry of that history and before
  anything the channel received after it, so every frame of the channel after it is live, and none
  is missing or repeated across it: the history is what the subscription read when it began, and an
  entry stored while it was read comes after the marker, never before. `cursor` is that of the last
  entry replayed, and absent when no entry was (a cursor that is the channel's newest entry, so
  nothing follows it). A channel that has ended still sends it before its `end`, since `closed` is
  in its history. A request whose history is refused (over the read bound, a cursor out of range, a
  position of the wrong kind) is refused before the stream opens and sends none. `now` sends the
  `head` frame and no marker, and `snapshot` sends the view, which is the whole of what it holds,
  and no marker. A client uses it to know that a replay is complete: it holds every entry of the
  channel up to the marker, so it can merge the replays of several channels in the order the
  entries happened (`compareEntryOrder`) before it goes on with what follows, with no probe
  request to learn where each ends. It is a frame of its own and not a second `head`, because a
  channel with nothing to replay has no cursor to give, and a `head` has one by its schema. It is
  not an entry of the channel's log. A client that resumes after a drop gets another from the
  history it replays again, which a client that has the first need not act on.
- **`live`** (`LiveFrame`): `{ type: 'live', channel, event }`, where `event` is an `item_started`
  or an `item_delta` (`ItemEvent`, above). It has **no cursor and no frame id**, and its schema is
  strict, so a cursor on it is refused: it is outside the cursor rules. A client's progress for the
  channel neither moves nor drops it, its last-cursor reading skips it (an `end` frame's `cursor`
  is that of the last frame that has one), and a resume by cursor never replays one. The frame is
  sent by the host for an agent channel it writes, which is always in the item form, with the items
  in progress told first on every subscription start. A channel left in the earlier form was
  written by an older release and has no writer behind it, so it has none to send.
- **`end`** (`ChannelEndFrame`): one channel of the subscription ended, and no more frames of it
  follow. `completed`: its `closed` entry was delivered, or the conversation closed with the channel
  open and whole (its writer was stopped; an agent's channel is left open for a reopen to continue,
  and `cursor` is the newest entry stored: a client resumes after it when the conversation is
  reopened, and gets what follows with no gap and no repeat). `cut_off`: this consumer did not keep
  up with it, or the conversation's subscriptions hold as much as they may. `failed`: no more of
  its entries will come, because storing the channel failed or no writer has it (a channel of a
  kind this release does not write, or one that was left as a newer release wrote it); a reopened
  conversation closes it as `lost` unless it is an agent's it goes on with. `cursor` is
  that of the last frame delivered for the channel, an entry's, the head's or the replay marker's, absent when none
  was, and the client resumes after it, or asks again from its position when there is none. The
  other channels go on, and the stream closes after the last one ends.

The `replayed` frame is an addition, not a version bump: a client built with the rule that skips a
frame of a type it does not know reads a stream that holds it, and one built before that rule fails
at it, as at `server_restarted`.

The server keeps no resumable state: what a connection holds (a place in a queue, the flag below)
goes with it. A frame's id cannot carry several cursors, so `Last-Event-ID` is not used for
streams: on reconnect a client re-sends its last cursor for each channel in the body, and the
server starts each channel after it.

**The `approvals` flag is kept** (#426 keeps it). It is today's flag and it says that this client
answers approvals: while one such client is connected, an approval waits for an answer, and with
none connected an approval is refused at once. It is not implied by subscribing to the tree
channel, which a read-only sidebar or a notification also does: only a client that sets it
counts. It is a claim, not a check: any holder of the token may set it and may answer any
approval of the conversation, as today, and a client that sets it and never answers holds every
approval until it disconnects. A request that sets it without the tree channel is refused, since it
could not see an approval to answer.

**The `ui` object says what a UI that follows the views channel can draw and take**
(`AttachedUiCapabilities`, `attachedUiCapabilitiesSchema`). Every field is required and an unknown
one is refused: `catalogue` (`{ major: 1, minor }`), `components` (the extended components it draws
natively, at most `MAX_UI_COMPONENTS`, none twice; the core ones are implied), `surfaces` (the
optional ones: `status`, `panel`, `notification`, `prompt`; `transcript` is implied), `sources`
(`node-output`, `node-entries`, `frames`) and `input` (`pointer`, `wheel`, `key`, `text`). The
lists are derived from the protocol's own constants, never copied. It is a claim like `approvals`:
the host keeps it while the subscription is open and tells an extension which surfaces and
components are attached, and it never changes what the views channel holds for anyone (a view is
not tailored per UI, which would break replay). A request that sends `ui` without the views channel
is refused, since there is no view it could describe. A subscription that follows the views channel
without `ui` is a UI that draws the transcript only, and a request from before `ui` existed parses
unchanged. The terminal and the web UI do not send it yet. The runtime's derived `UiCapabilities`
(`@sheavly/ui-runtime`) is the part of the object a catalogue derives, its components and surfaces.

A client subscribes to the tree channel to know what exists, and to a node's channel only when it
shows that node. Following one sub-agent is one subscription, not a filter over everything.

### What a subscription must check

The path names the conversation, so the server resolves every `channel` of the body **inside that
conversation only**. A channel of another conversation and a node id that does not exist answer
the same `not_found`, so a client learns nothing about conversations or nodes it cannot reach. A
cursor never selects a conversation. Each entry of the list is checked, and the request is refused
on the first that fails, before anything is sent: the refusal is an HTTP status decided before the
event stream opens, since a stream cannot change its status once it has begun. `snapshot` and
`tail` go through the same per-channel check and the same bounds as a cursor. Whether a channel
exists in this conversation is checked first, so a position is never judged against a channel the
client may not know of: only a channel that exists can answer `cursor_out_of_range`.

A request is bounded, and a request past a limit is refused, never cut or clamped. The schema
holds these: at least one channel and at most 32 (`MAX_SUBSCRIPTIONS`), none twice, and a `tail`
of at most 65,536 (`MAX_TAIL_BYTES`, which a test pins equal to the output store's read bound
`MAX_READ_BYTES`, so a tail is one read) and at most 1,000 entries (`MAX_TAIL`) on the tree
channel, which is numbered. Those are `bad_request`, as is a cursor that is not one.

The schema cannot see which kind a node's channel is, so **the server must apply the rest per
resolved channel, before it reads anything**: a `tail` is read as entries on a channel that numbers
them and as bytes on an output channel, and its `n` is at most `tailLimit` of that kind (`MAX_TAIL`
on an agent's channel, which the schema lets through at the byte bound); a cursor of the wrong kind
for its channel (an `s` cursor on an output channel, a `b` cursor on an agent's) is `bad_request`,
and so is a cursor of a kind a node kind that "chooses" did not choose. What only the server can
tell is `cursor_out_of_range`, a code of its own: a cursor past the end of a channel or before what
its log still holds, so a client asks again from `start` or a snapshot. A consumer that does not
keep up is cut off per channel, as above, and a subscription at `from: now` on a channel nothing
writes to is a held connection, so the number of connections a conversation serves is bounded too.
The schema bounds each subscription, not the sum: 32 channels of 65,536 bytes or 1,000 entries are
all in bounds, so the server bounds the sum too, and the connections: a request reads at most
8 MiB of stored history across its channels and is refused as `bad_request` for more, never cut
(a tail on a numbered channel is charged for what it sends, not for what it leaves out), and a
conversation serves at most 64 subscriptions at once, refused as `too_many_subscriptions` (`429`).
What a conversation's subscriptions hold is bounded in bytes too, 128 MiB all together, from the
moment their history is being read: history that does not fit refuses the request the same way, and
a live frame that does not fit cuts its channel off. A client that leaves while its history is read
stops that read.
`approvals` needs the tree channel, where an approval is seen. The server honours the claim: the
conversation counts the connection as one that answers approvals from the moment the request is
accepted, before its history is read, until the subscription closes, and gives that back on every
way out (the client leaving, a refusal, a read that fails). A request that makes no claim leaves
an approval refused at once, so a read-only sidebar or a notification is not mistaken for one that
answers.

**Earlier history** is not a subscription. A client that read only the end of a long history (a
tail, because all of it is over what one request reads) reads the entries before it with
`QUERY /conversations/{id}/history` (`queryHistoryPage`): `{ channel, before, limit }`, the
channel a node's or the tree's, `before` the sequence cursor of an entry the client already holds
and `limit` from 1 to `MAX_TAIL`, answered `{ entries }`: the `limit` entries just before that one,
oldest first, fewer when the channel begins sooner and none before its first. Its next page is
asked before the first cursor of this one, so the history is read backwards in bounded pieces, and
a request over what one request may read is refused `bad_request`, never cut, for the client to ask
for fewer. It follows nothing: a stored page, with no marker, no end and nothing held once it is
answered; while it is read it counts as one of the conversation's connections and against the
bytes its subscriptions share, so a server that has none to spare answers `429`. Only a
channel that numbers its entries has places to count back from, so the output of a command or a
service (cursors that are bytes, which `tail` and a cursor already serve) is `bad_request`, while
an agent's channel and the conversation's own (the tree, usage, views) are served;
`cursor_out_of_range` is a `before` no entry has.

Every route the model adds is private: it needs the bearer token like every route that does not
say `public` (the route table in [the contract](contract.md#what-a-server-accepts-and-answers)
marks the two that are).

## Commands

A command returns at once; what it did arrives on a subscription, never in its own answer
(#429, built). `POST .../prompts` answers `PromptSent`: the agent node whose channel carries the
run (the main agent's) and the id of the user message the prompt is. The conversation gives a
prompt that message id when it accepts it: a prompt that waits in the queue has it from then on,
and the tree channel's `prompt_started` (or `prompt_refused`), the tree channel's queue update and the
run's entries all carry it. A client that replaced the queue's lines learns which lines it
dropped by their ids (`dropped` on `queue_changed`). A command is addressed **by node**, and the
effects arrive on the channels.

- **Cancel**: `POST …/nodes/{node}/cancel`, no body, answers `200` with `{ ended: boolean }`
  (`CancelNodeResponse`). A command, a service and a sub-agent are killed through their task, as
  the agents' `control` (action `cancel`) does, and the request waits until the process has exited **for at most
  10 seconds** (`NODE_CANCEL_WAIT_MS`). `ended` is **true** when the node's process or task had
  exited by then, and **false** when it had not: the kill was sent and the process may still run (a
  process that cannot be killed never ends its task), and the node's channel and the tree say when
  it ends. The main agent is only signalled, as `POST …/stop` does (the conversation's one prompt
  switch): its run ends after the answer and the request does not wait for it, so its `ended` is
  always **false**, and with no prompt running the signal does nothing. A kind nothing can cancel
  (an extension's) is `400 bad_request`.
  **The agent that started a node the user cancelled is told.** The cancel is reported like any
  finished task: the starting agent gets the ordinary notice of a finished task (`task-finished`,
  or the `agent-report` of a sub-agent) with the task's status `cancelled`, queued for the session
  that owns the task and no other, at its next turn boundary, and an idle agent is woken for it as
  for a task that finished. A cancelled member of a group stays in the group's one notice, which
  arrives when the last member has settled. The agent's own `control` cancel is not reported: it asked,
  so it knows. Without this, a run held open only by that task ended with no word of what
  happened.
- **Send a message**: `POST …/nodes/{node}/messages`, `{ text }`, `204`. The request
  (`MessageNodeRequest`) holds only the text: who sent it is the caller, which here is the user. The
  main agent takes it at its next model call. An inbox holds at most 100 messages and 400,000
  characters together (`MAX_QUEUED_MESSAGES`, `MAX_QUEUED_MESSAGE_CHARS`) until the agent takes
  them: past that a message is `409 cannot_queue`, as for a full queue, until the agent has taken
  them (a running agent at its next model call, an idle one only at its next prompt). **A sub-agent is refused
  (`400 bad_request`)**: it is messaged only by the agent that started it, a rule of the session
  registry that this keeps rather than changes, so the user cannot steer a sub-agent through the
  API yet. A command, a service and an extension's node are no agent (`400`).
- **A command to a node that ended** is `node_ended` (`409`), apart from a node that is not there
  (`404 not_found`). A node that ended counts as ended after it is released too: a conversation
  releases a finished node once its end is reported, soon after it ends. The registry keeps no set
  of released ids: ids are numbered by one counter that only goes up, so an id whose number was
  issued and that no live node has is a node that ended, in this life or an earlier one.
  **After a restart and a reopen** the main agent and the sub-agents that were open go on under the
  node ids they had (a message to one is taken, as before the restart); the nodes the reopen could
  not go on with are history: the tree lists them (a command or service `lost`, an ended command
  as it ended), and a command to one is `409 node_ended`. A node of the reopened life is numbered
  past all of them. The node is resolved inside the conversation the path names, as a
  channel is, and ids are numbered in each conversation: an id another conversation also numbered
  is this conversation's own node, and one this conversation never issued is `not_found`, as is an
  id that is not a node id's shape. Existence is decided before `node_ended`, so a client learns
  nothing about a node it cannot reach. The text of a refusal names the node the client sent and
  never an internal id (a session's).
- **Stop, yield and the approval answer stay as they are.**
- Any token holder may command any node of any conversation the server keeps, as it may read it
  (see "Who may read what"): there is no scope yet.

**Answering an approval** stays `POST /conversations/{id}/approvals/{approval}`. It is answered by
its id inside the conversation the path names, once, with a response among the options the
request offered; an id that is not pending there is `unknown_approval`. The node id on the tree
channel says who asked, for display, and is never what authorizes an answer. An approval id was a
counter of its conversation's registry (`a1`, `a2`, …) that started again when the conversation
was reopened, so ids were not unique across conversations, and a stale client could answer a newer
approval that had the same id. **The approval registry makes the ids and holds this:** an id is
`a-` and a random UUID, unique within a conversation for as long as the server keeps it, reopening
included, so an answer can only ever mean the approval it was made for, and a registry made later
refuses an id it never issued. A schema cannot say "unique", so the protocol does not pin it; the
registry's tests do.

Reading a command's or service's complete output (#428) and listing nodes (the tree, #427) are
built; cancelling one node is new: no route does it today.

## Ordering

**Per-channel cursors, not one global order.** Within a channel the cursor is the order. Across
channels, causality is carried by links (the child's `opened` records the parent's cursor), and
`at` is enough for display. This reverses the "one ordered stream" goal of #21 and #23.

**The write order stamp.** A consumer that draws several channels together in the order things
happened, such as a replay or an export tool, needs more than `at`, which ties (an approval asked
in the same millisecond as an item) and drifts. Every durable entry of a conversation's channels
(the tree, an agent's, the usage channel, a command's or a service's `opened` and `closed`, and the
channel of a node of a kind an extension adds) may carry `order`: a non-negative safe integer from
one counter for the conversation, strictly increasing across all its channels, so a reader sorts
entries of any channels by it.

- **What it is.** A merge key. It is not a cursor: a client never sends it, a subscription never
  starts from it, and a channel's own cursor stays its only position. It is not an id either, and it
  is not unique across conversations: compare only entries of one conversation.
- **When it is given.** By the one counter of the conversation's process, when a writer is told an
  entry, in the same step that numbers it, so the order is the order things were decided in. The
  stores complete two channels' writes in either order, and an entry told earlier on one channel
  can reach the disk after one told later on another: its `order` is still the lower. A number
  may be missing from the sequence (an entry told for a channel that had already failed takes one
  and is never stored), so a reader relies on the order and never on the numbers being gapless.
- **A reopen continues it.** The reopened conversation's counter starts one past the highest `order`
  any of its stored channels holds, read from the newest entry of each channel (one small read per
  channel, including ones that ended long ago), so it never goes back or repeats, and the entries
  the reopen itself writes (a lost node's `closed`, the tree's `server_restarted`) are stamped
  from it. A channel whose newest entry cannot be read leaves a number unknown, and the counter
  then starts 1,000,000 past the highest it did read. A conversation stored without any stamp
  starts at 0. The counter never goes past `Number.MAX_SAFE_INTEGER`, the most an `order` may be:
  it saturates there, and once it has, entries tie on `order` and are ordered by `at`, channel
  name and cursor. **A limit.** That it never repeats or goes back after a reopen holds as long as
  no release that does not stamp writes to the conversation after it was stamped. If one does, a
  later release may repeat an `order` that is stored, and a replay then orders those entries by
  `at`, channel and cursor among equals only.
- **An entry with none.** An entry stored before the stamp existed has no `order`, and so has any
  entry a client builds, and the output entries a subscription makes from the output store (they
  are not stored in the channel and are not stamped). A reader ordering a mixed log puts an entry
  with none before every entry that has one, since everything stored before the stamp was written
  before any stamped entry, and orders entries with none by `at`, then channel name, then cursor
  (`compareEntryOrder` in `@sheavly/protocol`). Two stamped entries go by `order`, even
  when `at` disagrees, and by `at`, channel name and cursor only when their `order` is equal.
- **Compatibility.** The field is optional and a client that does not know it ignores it: the
  entry schemas drop an unknown key, and none is strict. It changes no version.

## A restart

When a conversation is reopened, the agents that were open go on, and every other node that was not
finished when the server stopped is closed as `lost`: a `closed` entry is written to its channel,
and the tree channel records the state change. The main agent and each open sub-agent keep their
node id and their channel: they come back `idle` (one whose run was cut off has the outcome
`interrupted`), their channel gets no second `opened` entry and goes on after its newest entry with
the ordinals of the store, and the tree says it with a `node_updated` only when the node differs
from what it held (reopening again writes nothing). A command or service that was running is
always `lost`: its process died. An agent is `lost` only when it cannot be gone on with: its
session has no `sessionId` on its node, it hangs from a node that did not go on (a conversation
stored by a release that ended its main node on close: its sub-agents end as they did), its
channel cannot be gone on from, or its stored history cannot be read. A channel with no `closed`
entry in a conversation that is not live is repaired at that point. The conversation says so once
on the tree channel (`server_restarted`, below), and a node that is `lost` is what a client reads
for each one.

What is built: the host closes every node channel the store holds with no `closed` entry that the
reopen does not go on with, before the reopened conversation has a node of its own, with state `lost`, no outcome and no exit code,
at the next position of a numbered channel and at the last offset of a counted one. It does so
once: a channel that ends in `closed` is left alone, so reopening again changes nothing. A channel
the store refuses another entry for, being at a limit, is left as it is, and reads as lost. The
tree channel is stored too and goes on from where it was: each node the stopped process left open
is closed on it as `lost` (a `node_closed` entry with the node as the tree last had it; an agent the
reopen goes on with is not, and is not counted in `server_restarted`), and each
approval it left waiting is given up (`approval_cancelled`), since nobody can answer it now. When
the reopen closed at least one node as `lost` or gave up at least one approval, one
`server_restarted` entry follows those entries, before the `node_updated` entries of the agents the
reopen goes on with. It holds `lostNodes`, the nodes closed as lost by `id` and `kind` (at most
`MAX_RESTART_LOST_NODES`, 20, in the order they were closed; a client has each node, title
included, from the tree), `lostNodeCount`, how many were closed as lost in all (at least the
nodes listed, more when the list was cut), and `approvalsGivenUp`, how many waiting approvals were
given up. It holds no title and no text, and stays far under what an entry of the tree channel
may hold. It is written only when the reopen found nodes still open or approvals still waiting: a
conversation whose nodes all ended, closed by a person and reopened any number of times, gets
none, and a conversation that is already live is not touched. It is an event of the log and not
tree state, so a snapshot does not hold it: a client that wants it reads the tree from `start`,
where it comes in order after the entries that closed the nodes and before the updates of the
agents that went on. A client reading the subscribe stream skips an entry of a type it does not know and goes
on, so an entry type added to the tree channel does not stop it; a frame of a known type that does
not parse still ends the stream. A client built before that rule cannot read a tree replay that
holds `server_restarted`: its subscribe stream fails at the entry. A client that attaches with a
snapshot taken after the entry was written is not affected (a snapshot does not hold it), and a
client already connected live is not either. The 0.1.0 line is not frozen and nothing outside this
repository ships a client, so the entry is not a version bump. The limit goes the other way for a
release without the entry: it cannot go on from a stored tree that holds one, tells
`storage_failed` once and does not extend the tree. The agents it goes on with are `idle`, so a snapshot after a reopen shows no node
as running that is not. A stored tree channel that cannot be gone on from (an entry no client could read, or one
that ends in `closed`) is not written: the conversation still reopens, and the failure is told once
as `storage_failed`. The usage channel goes on from where it was the same way, with each node it
recorded kept under its id, so the total still covers the earlier nodes; it fails as the tree does.
The conversation's write order goes on too (see "Ordering"), from the highest `order` stored on any
channel, whether or not the reopen reads that channel otherwise.

The sessions come back from the channels, not from the stream. An agent node names its session
(`sessionId`), and that id is the link to the session's own history file. A session the reopen goes
on with keeps its node; one it does not go on with (a main session closed by an earlier release)
gets a node of its own, so one session can be several nodes over a conversation's life (the main
session keeps its id across reopens): a reopen groups the agent nodes by session id, in the order
each session first appeared and with the content of its last node, and reads which sessions go on
from the tree (a session whose newest node is `running` or `idle` and hangs from the node its
parent session goes on with). A release is recorded on the tree as
`session_released`, named by session id, because the release deletes the node registry's nodes and
a restored node is not on the tree. A node stored without a `sessionId` (a conversation written
before the id existed) restores its sub-agent as lost: it is not a live session and owes no report.

## Storage

Per-channel logs, one append-only file or table per node channel. The cursor is the channel's own:
the byte offset into its output for a command or service, the entry's sequence number for the
others. This is the layout #246 (a SQLite database per workspace) keeps behind the same
interface. A conversation stored in the old layout (one stream of everything, no `channels/`) is
given its channels when it is first reopened: the host builds them from the stream and the user
messages and creates the set whole, leaving the stream and the histories as they were. What the
migrated tree and channels hold is what the stream said. Each life of a session is a node and an
agent channel in the item form, a command or service a two-entry channel, and a main agent's runs
have `run_started` where the prompt's text is known for certain (from the queue, or the history
message the run's time and id join), none where it is not; a sub-agent's runs have no
`run_started`. A node the stream never saw end is closed `lost`, and the tree is left open. What it
lacks: no usage history (the usage channel starts at the reopen, with `earlierUncounted`), no
approvals, and no entry the stream never carried. Replay and the stored listing read both layouts
and never migrate. A conversation that could not be migrated reopens as it was, without a
transcript, and says so on its stream.

What is built: `ConversationStore.channel({ id, channel })` is the log of one channel, kept by the
file store as `channels/<channel>.jsonl`; a conversation has no `stream.jsonl` of its own, only an old one an earlier release left, which is read and never written. An agent's,
a command's and a service's channel are stored as the conversation runs, with `opened`, `updated`
for an agent and `closed`; the tree, usage and views channels are stored beside them
(`channels/tree.jsonl`, `channels/usage.jsonl` and `channels/views.jsonl`, numbered from `s0`, never closed while their
conversation exists, so a reopen can go on from them), and so is the channel of a node of a kind an
extension adds, with the entries the extension wrote. A stored line
is one entry of at most 64 KiB, so a command longer than that is shortened in its `opened` entry;
a line may hold the entry's `order`, which the store keeps as given and refuses when it is not a
whole number from 0.
Retention is per channel: 4 GiB for a channel, 32 GiB and 5,000 channels for a conversation, and a
channel that refuses an entry for a limit takes no more. A conversation used for weeks keeps its
story in one channel, which the store reads from a tail or a cursor without reading the rest. The layout, the rules and the limits are
in the [storage design](../../storage/docs/design.md).

What is built of subscriptions: `QUERY /conversations/{id}/subscribe` (`streamChannels`) serves the
channels the store keeps for a conversation's nodes (an agent's, a command's and a service's) and
for its tree, its usage and its views, stored history and then what the channel's writer stores next, joined by each entry's
place in its log so none is missed or sent twice. It reads only the entries it sends: the channel's
`head` says where it stands, and a tail or a cursor on a numbered channel begins at its place, so a
client that reconnects to a conversation of weeks reads its last entries and not the channel. The
tree, usage and views channels are served like any other, and
from `snapshot` each sends its view as one frame first (`GET /conversations/{id}/tree` and
`GET /conversations/{id}/usage` answer the same snapshots with no stream), then the entries after its
cursor. A command's or a service's channel
carries its complete output between its `opened` and `closed` entries, made from the output store
and followed as the capture stores it, joined by byte offset (see "Command and service channels").
A channel that does not exist, belongs to another conversation, or is the tree, usage or views of a
conversation that keeps none is `not_found`, with one message. A channel with more than 1,000 live frames waiting for its consumer, or whose frames would
take the conversation's subscriptions past what they may hold, is cut off on that channel (`end`
with `cut_off`), and a channel whose storage failed, or that no writer has, ends as `failed`. A
conversation that closes ends its node channels with their `closed` entries, which a client reads
like any other, and its tree, usage and views channels as `failed`: the writer stopped, and the channel is not closed,
so that a reopen goes on from it.

The snapshot is held in memory by the server, so it counts against what a conversation's
subscriptions may hold (128 MiB) and not against the 8 MiB of stored history a request may read:
that bound would make the tree of a long conversation unservable. The tree keeps at most
`MAX_TREE_NODES` nodes (`applyTreeEntry` drops the oldest ended one nothing hangs from), and an
entry of the tree channel is cut to 16 KiB of JSON (16,384 characters), a quarter of what a store
keeps, so that a snapshot at its bounds is about 32 million characters: about 32 MiB of ASCII, up to
three times that in bytes for wide characters. What does not fit is cut: an approval's command,
concerns and tool name, with its first concern saying so and the request then offering only to skip
it, and its call id, which is cut to what a node keeps of one (200 characters) whatever its size; a
command's command, output (its start is dropped and its end kept), description, reason and error, the
costliest first; an answer's message, with a trailing `…`. What is cut is not stored whole on the
channel. A cut never lands inside a surrogate pair, and a lone surrogate in a text that
is cut is replaced; an approval request that fits is stored as asked, so
a strict JSON reader reads its text with the same care as any text of a channel. The tree channel has
a channel's usual 4 GiB quota, counted in bytes, and shares the conversation's 32 GiB with the node
channels; a client that changes the queue some hundred thousand times can fill it, and the tree then stops
being written and its snapshot is refused (`507`) for the life of the conversation.

## Transport

HTTP with server-sent events. The envelope does not depend on the transport. A WebSocket is
reserved for an interactive attach to a task, if input to tasks is ever built; it is not part of
this design. The server checks the `Origin` and `Host` of every request (#435, built): it came
before the subscribe endpoint and the complete output (#428), which expose more through the same
bearer token, so that output with secrets is never readable on a server without the check. A request for a name the server does not list, or that carries an origin it does not list,
is `403 forbidden` before any route, public ones included; the names and origins are
`SERVER_ALLOWED_HOSTS` and `SERVER_ALLOWED_ORIGINS` ([the API](../../../apps/backend/docs/api.md#security)).

### Live frames

`QUERY /conversations/{id}/live` with `{ streams: string[] }` (one to four distinct namespaced stream
names) answers `application/octet-stream`, never server-sent events, until the client leaves or the
conversation closes. The body is a sequence of frames, each
`[u32 headerLength][header JSON][u32 payloadLength][payload]`: both lengths are **big-endian**
(network order), the header is UTF-8 JSON `{ stream, seq, mediaType, width, height, at }`
(`liveFrameHeaderSchema`), the payload the image. Every length is bounded and refused past its cap by
the writer (`encodeLiveFrame`) and by the reader, before it allocates: the header at
`MAX_LIVE_HEADER_BYTES` (1024), the payload at `MAX_LIVE_FRAME_BYTES` (2 MiB). The media types are
`LIVE_MEDIA_TYPES` (`image/jpeg`, `image/png`, `image/webp`), checked by magic bytes by the host that
takes the frame, on its own copy of the bytes (size, signature and type are judged on the copy that
is sent); `seq` counts the frames a stream passed (a gap means some were dropped).

**For a consumer of frames.** A frame is untrusted bytes from an extension. The signature check
proves only the first bytes, so a JPEG may carry trailing HTML, and `width` and `height` are the
extension's claim, not what the image holds. A consumer bounds the decoded size itself, never builds
a `data:` or `blob:` URL from the header's `mediaType` unless it is in the allow-list and the bytes
are checked again, never writes a frame anywhere, and treats `seq` and `at` as the extension's
frame, not as more than the host's order and wall-clock time of taking it.

The wire has no heartbeat and no idle bound: a follower that connects and goes silent keeps one of
the conversation's follower slots until the transport notices (about the operating system's TCP
timeout, an estimate, not measured). The cap of followers protects memory, not access; a dead client
noticed within a bounded time is issue #825.

Frames are **not stored**: they are never written to a channel, the history or any file, and a
request sees only the frames pushed after it was accepted. This is the one documented replay gap: a
UI that was away sees no frame it missed, and the record that replays is the poster a view keeps. A
reader that is slower than the stream sees the newest frame of each stream, never a backlog. Up to
`MAX_LIVE_FRAMES_PER_SECOND` (30) frames per second pass per stream and up to `MAX_LIVE_STREAMS` (4)
streams are open per conversation.

## Free text in the schemas

Every free-text field of a node and of the tree channel is untrusted text, whatever the schema
checked: a command's `command`, `description`, `output` and `error`, the `text` of an `output`
entry (what a command printed, with any escape sequence it wrote), an extension's `text`, a queued
line, an approval's command and message. A front end escapes each as the terminal's
`plainTerminalText` does and never passes it to the screen as it is, since `text` and the others
accept escape sequences. Only a node's `title` and status text are refused them, as one line of
plain text (the terminal test in `apps/terminal` holds that rule to the terminal's class).

The schemas bound these: a node's `command` is at most 131,072 characters, its `description` 2,000,
an `await_tasks` reason 1,000, its `output` 30,000 (the most the runtime keeps, pinned equal by a
test there), an error text 2,000, a tool call's id 200, a queued line 20,000 and an entry's `type` 128. A cap is a bound for the wire and not a limit the system puts on a producer: `run_command`
takes a line of any length, `await_tasks` a reason of any length and a failed task's error is its
message as it is, so **whoever builds a node's body for the wire shortens each**, or a long one
would have no valid node (the node registry holds only a node's title and status, and shortens
those). A snapshot holds at most 1,000 nodes and as many approvals: the node registry refuses a
node past the first bound and the approval registry a request past the second, so a snapshot never
has to be refused instead. The tree keeps every ended node, so over a long conversation it would
outgrow the first bound while the registry does not: `applyTreeEntry` drops the oldest ended node
that no node under it needs once the tree holds more, so a snapshot and a replay stay the same
tree and a child never points at a node that is gone. A node id is lowercase, so
two cannot differ by case on a disk that ignores it.

What they do not bound, so a front end and a server must: an approval's own fields (`id`, `tool`,
`command`, `concerns`, `options`, the answer's message) are the approval schema's, unchanged;
an output log's `reason`; the `data` of an extension kind is capped in bytes but not in depth, and
a value nested a few thousand levels deep makes `safeParse` throw a `RangeError` before the byte
cap is checked, so a client wraps parsing of a frame in a `try` and drops the frame; the array of
`channelLogSchema` and any extra field of its entries, which are loose on purpose, so whoever feeds
it bounds the input; and a snapshot as a whole, since 1,000 nodes at their caps are a large
document, so the server counts it against what the conversation's subscriptions may hold (#427). A title is one line but not an identity: look-alike
letters, combining marks and a title like another's are accepted, and only text that draws as
nothing is blank.

An extension's name is reserved by the manifest too: a node kind and a tree event cannot use
`agent`, `command`, `service`, `tree`, `usage` or `views` as their extension, and a manifest named so is
refused, as is a work kind outside its extension's namespace.

## Who may read what

Any token holder reads a task's complete output, for now: the subscribe route serves it as the
channel of its node (#428). **Command output may contain secrets**: a command prints whatever it
prints (an environment, a credentials file, a token in a URL), and the output store holds every
command's output, all of it, not the bounded preview the old stream carried. The server does not look
for secrets and does not redact: whoever may subscribe to a conversation reads everything its
commands printed. A front end shows it as untrusted terminal text, escaping it as the terminal's
`plainTerminalText` does and never passing it to the screen as it is, since it holds whatever
escape sequence the command wrote. Scopes and redaction wait until a remote server exists. Two
facts about what is already reachable: what the model read with the output tool, and a command's
result, is in the history that `GET …/messages` carries, so some of the output was
reachable through history before this; and an extension holding the `output:read` grant reads it
through its own service. The `Origin` and `Host` check (#435) is in front of the route, as of
every route.

**Open, and not decided here: what profiles mean for this.** Today one server holds one token,
and every route that takes a conversation id accepts any conversation the server keeps, whichever
profile it runs on. Profiles separate credentials, models and where a conversation is stored; they
are not a security boundary between token holders. So a client that holds the token can read the
complete output of a command in a conversation on any profile (#428 serves it). #438 accepted that
with a caveat about profiles that was to be written down. This paragraph is the facts as the code
has them. What the caveat should say, and whether profiles are ever to be a boundary, is a decision
for the owner.

## Where each old entry went

_Historical._ The old stream carried 24 loop events and 16 updates; every one has a place in the
model: see [the mapping](wire-model-mapping.md). It also lists the three decisions the mapping
left for the schema and registry work.

## Who changes

Every workspace that read or wrote the old stream, found by what imported it, with what changed
in each and in which issue (history; the stream is removed): see
[the consumers](wire-model-consumers.md).

## What this changes

All of it is sub-issues of #387, one pull request each, blocked by #438 through #422:

| Issue | What it does                                                              |
| ----- | ------------------------------------------------------------------------- |
| #422  | The node and channel schemas in the protocol                              |
| #423  | One node registry in place of the session and task registries             |
| #424  | The host's scopes, the loop's task delivery and the tools on the registry |
| #425  | Each node's channel as its own log in storage                             |
| #426  | One subscribe endpoint serving node channels                              |
| #427  | The tree channel and its snapshot                                         |
| #428  | A command's or service's output through the API                           |
| #429  | Commands addressed by node; prompts answer with ids                       |
| #430  | The client on subscriptions                                               |
| #431  | The terminal's status line and approvals on the tree channel              |
| #432  | Replay and the workbook reading channel logs                              |
| #433  | Extensions contributing node kinds                                        |
| #434  | The item model on agent channels                                          |
| #435  | The `Origin` and `Host` check, before or with #426 and #428               |
| #436  | Removing the old stream, session and task wire types                      |
| #437  | Migrating conversations stored in the old layout                          |
| #511  | The loop's events on agent channels (phase 1), which #437 and #512 need   |
| #512  | The terminal's transcript on the main agent's channel                     |

The first release waits for this: the protocol version is not frozen until the model is built. It
does not hold up the discovery, service and `sheavly` command work, which touch no event schema.
#399 and #415 are built on today's stream, and wait for this decision or are written against the
new model.
