# @sheavly/runtime

The stateful services a run uses, with nothing about files or code: the session tree and its
inboxes, background tasks, and approvals. `createHarness` (`@sheavly/host`) makes one of each per
run; tools and the loop share them.

Sessions and tasks are views of one **node registry** (`NodeRegistry`, `nodes/`): a session is an
agent node, a command or service is a node of its own, and a sub-agent's task is the agent node its
session already is. The registry owns each node's lifecycle through the protocol's one status
machine (a move the table does not list is refused, and a terminal state is reached once), the
ownership scoping and the release rules of finished nodes, and an in-memory log per node channel
and for the tree. `SessionRegistry` and `TaskRegistry` keep their APIs. `createHarness` builds the
tasks on the sessions' nodes (`new TaskRegistry(sessions.nodeOwners)`) and returns the registry as
`Harness.nodes`; an extension never holds it. A node's title and status (not a session's: it reads
back what it was given) are made one line, capped
and non-blank as the node is made, since the wire refuses anything else.

Background work starts through `startWork({ tasks, work })` with a `WorkDefinition` built by a
kind's factory (`finiteWork`, `agentWork`, `serviceWork`, or a tool's own such as `subAgentWork`),
which fixes the policy so a caller names a kind and never passes it. `agentWork` is finite work named
apart (`TaskInfo.kind` is `agent`), so a UI can count sub-agents, commands and services separately. `startWork` is the only source file that may
call `TaskRegistry.start` (`harness/no-direct-task-start`); `start` itself still defaults to
`backgroundKind: 'task'`: finite work. `backgroundKind: 'service'` is never
awaited; its eventual completion still produces a delivery. `TaskRegistry.hasPendingTasks(sessionId?)`
includes non-service running tasks, their held grouped results, and ready, undelivered completion
notices: what keeps a sub-agent's loop open. A main session holds only for
`hasAwaitedTasks(sessionId?)`, running members of an `await_tasks` group. `hasWakingDeliveries`
says a ready notice reports finite work, so an idle conversation starts a run for it; a
service's notice does not. A finished finite member keeps a sub-agent's run alive until its group
is delivered, even if only service members remain; a group containing only running services does
not.

`TaskRegistry.group({ ids, reason, sessionId? })` returns immediately and holds its members for
one delivery when the last settles, including cancelled members. Duplicate, already grouped,
service and already delivered IDs (`task_delivered`) throw `TaskError` without changing anything;
empty groups are rejected. An ID the session has no task for (never issued, released, or another
session's) is refused as `unknown_task` with one message, so it reveals nothing about other
sessions. A task cancelled on request was never notified, so it can still join a group until the
next model step releases it; a cancel and a group in the same response both work.
Already settled members join the group instead of producing separate undelivered notices.
After validation succeeds, the explicit `reason` is stored on every member's `TaskInfo` as well as
on the delivery. It remains available through `get`, `list`, `byCallId` and `takeDeliveries`, even
after delivery; these return independent snapshots. Rejected groups assign no reasons, and
ungrouped tasks do not infer a reason from their command or description.
Membership persists after delivery until each task is released. A cancellation by an agent
(`cancel`, what `control`'s `cancel` calls) remains silent: its caller knows. `cancel(id, reason?)`
takes the abort reason that tells a cancel from an interrupt: `TASK_INTERRUPT_REASON`
(`tasks.constants.ts`) is the reason of an interrupt for a correction. `cancelByUser(id)` is the
cancel of a user's command (`NodeCommands.cancel`): it stops the task the same way but does not
silence it, so an ungrouped task settles into a notice for the session that owns it, with the
status `cancelled`, like any finished task, and a group member stays in its group's notice. A
task's status is what its run reported: a run that resolved with exit code 0 is
`completed` even when a cancel aborted its signal before the registry recorded the result, and
`cancel` returns that status. Any other end after an abort is `cancelled`, for every work kind.
Task observers still receive every start/end immediately, even for held groups.
Registering an already-settled group also wakes `nextSettled` waiters, so a parked run can consume
its new delivery without waiting for an unrelated task to finish.

`takeDeliveries(sessionId?)` consumes ready `TaskDelivery` values (`{ tasks: TaskInfo[], reason?:
string }`) once, in readiness order, with group members in requested ID order.
`hasDeliveries(sessionId?)` checks readiness without consuming. Supplying a session filters all
these queries and group validation by ownership, while allowing generic tasks with no session ID;
a child cannot consume its parent's results. `cancelSession(sessionId)` cancels exact ownership
only (descendant signals cascade separately); `cancelAll()` remains registry-wide. The run has one
registry for every session, so a session's reads are scoped: `list(sessionId?)`,
and `getOwned({ id, sessionId })` show only what it owns (and tasks with no owner), and another
session's id reads as unknown; a tool checks `getOwned` before it cancels. The loop's abort and a
sub-agent's shutdown cancel their own session with `cancelSession`, never `cancelAll`. `takeUnreported()` and `hasUnreported` are compatibility views over ready deliveries.

`TaskRegistry.runningTasks(sessionId?)` returns fresh metadata-only `RunningTask[]` snapshots
(from the protocol's notice types) in task start order: `{ id, title, reason, startedAt, group? }`.
It includes every compatible running task, including services, excludes settled tasks, and never
consumes deliveries. `title` is the description; `reason` is the stored group reason or falls back
to the description. `group` is the first requested member ID, stable even after that member settles,
not an ID array. Returned arrays and entries share no mutable state with the registry. This query
does not limit count or text; consumers bound snapshots when constructing a notice.

Scoped snapshots include exact session ownership and generic tasks, not parent or child ownership.
If a group has any member incompatible with the caller, its compatible running tasks remain visible,
but their shared group ID and reason are hidden: the reason falls back to each description. This
avoids exposing another owner's task ID or combined context. An unscoped caller sees all metadata.

A group's `sessionId` validates its members, not ownership of the group itself. A generic-only
group remains shared with every session. Delivery to a scoped consumer requires every member
to be compatible with that session; an unscoped group spanning different owned sessions needs
an unscoped consumer, not either session's loop.

```ts
import { SessionRegistry } from '@sheavly/runtime/sessions/sessions.service';
import { TaskRegistry } from '@sheavly/runtime/tasks/tasks.service';
import { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
```

| Module       | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sessions/`  | `SessionRegistry`: the session tree, inboxes, session updates (`subscribe`), and the run feed: the events and the items a loop makes in one ordered, synchronous feed, each record `{ sessionId, messageId, at, event \| item }` copied once, with a queued re-entrancy rule (`publish`, `publishItem`, `subscribeRun`; `RunFeed`). Nothing is numbered, kept or replayed; what a reopen restores from is the channels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `nodes/`     | `NodeRegistry`: every node of a conversation, of any kind, its lifecycle through the one status machine, a log per channel. `NodeChannelWriter`: stores each node's channel, and for an agent always in the item form: its completed items (one `item` entry each, `format` on the `opened` entry, in place of the events they replace, which the loop still publishes and the writer hears and does not store, and an item too large for an entry kept as a header) and the loop's other events (an `event` entry each, one too large to store kept as a marker), tells its followers (the items in progress too, as live events), closes the ones a stopped server left as `lost` and leaves one of a form it does not know. `NodeCommands`: resolves a node id to what a command to it reaches, and cancels or messages it                                                                                                                                           |
| `tasks/`     | `TaskRegistry`: background tasks a run waits for, checks on and cancels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `approvals/` | `ApprovalRegistry`: requests a UI answers with `respond`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `migration/` | `transformAgentChannel`: the pure, streaming transform of a stored agent channel of the earlier form (events) to the item form, with the old-to-new cursor map of the cursors a caller names and `rewriteSpawnedAt` for a child's `opened` entry. `AgentChannelMigration`: moves every agent channel of the earlier form of one conversation to the item form, once and as a unit (two streamed passes, the children's `spawnedAt` moved with their parents, a channel that cannot be read, and every channel below it in the `spawnedAt` chain, left as it was), which the host runs when it reopens the conversation. `PreChannelBuilder` (`pre-channel/`): builds, from a conversation stored before the channel layout (its stream and history, read lazily through factories), the channels the layout has (the tree, a channel for each session, command and service, stamped with the stream's write order) for `createChannels`, with a report of what it found |
| `locks/`     | `KeyedLocks`: serializes changes per string key, so two changes to one key never overlap; it knows nothing about what a key names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `views/`     | `ViewsRegistry`: a conversation's views channel: each view's authoritative state (its snapshot), changes checked with the protocol's fold before anything is written, writes coalesced to one entry per view per 100 ms, per-owner budgets on the entries written, notifications expired at their ttl. `LiveView` holds one view and its write window, `ViewBudgets` what each owner has written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `usage/`     | `NodeUsageLedger`: what each node's model calls used, and the total, as the usage channel stores it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `output/`    | `OutputBuffer`: bounded first/last lines and shortened long lines for process and task previews                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `errors/`    | `SessionError`, `TaskError`, the approval errors, and `errorMessage` / `isMissingPath`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `testing/`   | Fakes for tests: sessions, approvals, `startTaskTool`, `useKeyedLocks`, `isolatedGitEnv` (the environment for a test that spawns git: no `GIT_*` variable)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Docs

A node and its session or task are looked up both ways, with no scan: `SessionRegistry.nodeIdOf` and
`sessionIdOf(nodeId)`, `TaskRegistry.nodeIdOf` and `taskIdOf(nodeId)`. A lookup answers nothing for a
node that is no session or has no task (a command has no session, the main agent has no task) and for
one that was released.

A sub-agent whose run completed stays `idle` and is not released by the delivery of its report;
`SessionRegistry.closeAgent(id)` ends it and every idle session under it as completed and releases
them (false, and nothing changed, while one is running, for a main session and for an id that is
unknown or already released).

`NodeRegistry.list(caller)` shows a caller the nodes under it at any depth and the nodes nobody
started, no longer only the ones it started itself, so a parent sees its sub-agents' children too;
a node of another branch still reads as unknown. `NodeReader` (`nodes/`), `new NodeReader({ nodes,
sessions, tasks })`, reads for a session its own node and everything under it (`list` without
itself, `subtree` with it at depth 0, `get` one node with its task and report), siblings running
first and then the most recently active, and nothing else: another branch's node, a released one and
one that never was read alike. With an optional `closed` lookup, `closedReason({ sessionId, id })`
gives the reason a host closed a gone sub-agent for (`CLOSED_NODE_REASONS`), only to the session
that owned it and its ancestors. It is what the `nodes` run service answers through (see
[scoped services](docs/scopes.md#nodes)).

`NodeCommands` (`nodes/`), `new NodeCommands({ sessions, tasks })`, is what a command to a node by
its id reaches. `target(nodeId)` is the main agent (its session), a sub-agent (its session and its
task), a command or a service (its task), or `other` (an extension's kind); it throws
`NodeCommandError` as `unknown_node` for a node this conversation never had, and `node_ended` for
one that has ended, a released one included (an id the registry issued that no live node has,
`isReleased`: it follows from `NodeIds`, the counter the ids are minted from, which only goes up and
which a reopened conversation starts past the ids it stored), decided in that order. `cancel` kills
a command, a service or a sub-agent through its task (`TaskRegistry.cancelByUser`, so its starter
is told) and waits for it to exit, for at most `NODE_CANCEL_WAIT_MS`, and answers `{ ended }`: false
when the kill was sent and the process had not exited (a process that cannot be killed never ends
its task); the main agent is refused (`cannot_cancel`), since its stop is the conversation's prompt
switch. A refusal's text names the node id it was given and never a session's.
`message` queues the text for the main agent as the user, and refuses a sub-agent (only the agent
that started it may message it), a command, a service and an extension's node (`cannot_message`),
before anything is queued, and a full inbox (`inbox_full`): `SessionRegistry.send` holds at most
`MAX_QUEUED_MESSAGES` messages or `MAX_QUEUED_MESSAGE_CHARS` characters together for a session, for
every sender, and always queues a message when none waits, however long.

`TreeChannelWriter` (`nodes/`) stores the conversation's tree channel from what the node, task and
approval registries do, plus the notices the host tells it (`noteQueueChanged`,
`notePromptStarted`, `notePromptRefused`, `noteStorageFailed`): `TreeChannelWriter.attach({ nodes,
tasks, approvals, nodeIdOf, storage })` opens it, `stop()` ends the writing when the conversation
closes (the channel is not closed, so a reopen goes on from it). `snapshot()` is the tree the
stored entries build, with the cursor of the last (the protocol's `applyTreeEntry` is the fold), so
a client that starts from it and follows after that cursor gets what a replay gets; `follow` tells
each entry the store takes, with its place in the log. A command too long for an entry is cut, and
an approval whose command was cut says so as a concern. A reopened conversation hands the writer
what `TreeChannelWriter.readStored({ store, id })` found as `storage.resumedTree`: it goes on
from the stored channel, closing the nodes the stopped process left open as `lost` and giving up
its waiting approvals, and writes nothing (telling the failure once) if the stored channel cannot
be gone on from.

The conversation's own channels share one piece of storing: `StoredChannel` (`nodes/`) numbers each
entry it is told with no gap, writes them in the order they were told, keeps the view the stored
entries build beside the cursor of the last (so `snapshot()` is the view of exactly what is stored),
tells followers each entry with its place in the log, and ends on a failed write or a stop;
`readStoredChannel` reads a stored one back for a reopen. `TreeChannelWriter` and
`UsageChannelWriter` are each a `StoredChannel` plus what tells it entries, `ViewsRegistry` is one
too, and each is a
`ConversationChannel`, which `ConversationChannels` holds by name for the host.

`ConversationOrder` (`nodes/`) is the conversation's write order: one counter, given to every
writer as `NodeChannelStorage.order`, whose `stamp(entry)` is the one place an entry gets its
`order`. `StoredChannel.tell` (the tree and the usage channel) and `ChannelWrites.write` (every node
channel: an agent's, a command's, a service's and an extension node's) call it as the entry is
told, so a writer built on either stamps with no code of its own; `closeLost`, which appends
the `closed` entry of a lost node at reopen, takes the counter too. A new conversation starts at 0, and a
reopened one at `ConversationOrder.readStored({ store, id })`: one past the highest `order` in the
newest entry of each stored channel, one small read each, `ORDER_READ_BATCH` at a time. A channel
that cannot be read, or a store that cannot list them, starts the counter `UNREADABLE_ORDER_GUARD`
past the highest it did read. The counter saturates at `Number.MAX_SAFE_INTEGER` (in `stamp` and in
the seeding), where entries tie on `order` and are ordered by `at`, channel and cursor. That it never
repeats or goes back after a reopen holds as long as no release that does not stamp writes to the
conversation after it was stamped; if one does, a later release may repeat a stored `order`, and a
replay then orders those entries by `at`, channel and cursor among equals only. The migration of an earlier-form channel keeps the `order` of the
entries it passes through. The order is the one the writers were told in, not the order the disk
finished.

`UsageChannelWriter.attach({ nodes, run, storage })` stores the conversation's usage channel from
the loop's `usage` and `turn_end` events as the sessions publish them (`run` is the registry's
`subscribeRun` and `nodeIdOf`; it ignores the items on the feed). `NodeUsageLedger` (`usage/`) is the one place usage is counted:
each node's calls, tokens with the cache tokens apart, the cost each call carries (the model's
configured rate; a call with no price is counted as unpriced and adds nothing, one with no tokens as
missing), `incomplete` when a turn ends with no usage reported, and an agent's context from its last
call that counts (a summary call is in the figures and not in the context). It keeps at most
`MAX_TREE_NODES` records, dropping the oldest of nodes that are not open and saying which, with their
calls kept in the total. A provider's numbers are checked first: tokens that are not whole, negative
or inconsistent count as not reported, a cost that is not a finite amount as no price, and sums are
held at the largest safe integer, so no call can make an entry the channel's schema refuses (one
refused entry ends the channel). A reopened conversation goes on from
`UsageChannelWriter.readStored`; one stored before the channel existed (`NodeChannelStorage.reopened`
with nothing stored) opens a new channel that says it did not count what came before
(`earlierUncounted`), so its total is a lower bound.

`ViewsRegistry` (`views/`) is the conversation's views channel (the protocol's `views/`,
[the wire model](../protocol/docs/wire-model.md#the-views-channel)): a `StoredChannel` that is also
the owner of each view's state. `ViewsRegistry.attach({ storage, schedule?, limits? })` opens the
channel (`createHarness` makes one per conversation that keeps its channels, as `Harness.viewsChannel`);
a reopened conversation hands it `storage.resumedViews` (`ViewsRegistry.readStored`), which holds the
views and what each owner has written. `put`, `patch` and `remove` answer at once, never wait for
a write, and take the `owner` they are given (the extension API stamps it; the harness is an owner
too). Every put and patch is checked first with the protocol's schemas and `applyViewEntry`, on the
view as it now is, pending changes included, and then with the protocol's `validateView` on what
the writer supplies (a put's whole view, a patch's incoming components only), which refuses a
component of a type this version does not know (the channel's schemas keep one, for a reader older
than its writer; the writer here is this version, so it is a mistake: a patch can change an
unrelated part of a view that holds one, but a writer cannot send one, not even a copy of one it
holds): a refusal (`{ ok: false, refusal: { code, path,
issues? } }`: `invalid_view` with the bound each issue broke, `unknown_id`, `ambiguous_id`,
`cannot_append`, `unknown_view`, `too_many_views`, `too_many_owner_views`, `budget_exceeded`,
`channel_closed`) writes nothing, keeps the view's last good state and never holds a value. A view
writes at most one entry per `VIEW_COALESCE_MS` (100 ms): its first change in a quiet period is
written at once and opens a window, what follows is merged (patches join in order; a merge of more
than 50 operations or no smaller than the view becomes a put; a put stands in for what came before
it) and written when the window ends, so its final state is always written; a snapshot (and `stop`,
and a removal) writes what is owed first. `rev` is assigned by the registry and rises by one per
entry written. Budgets are per owner: `MAX_OWNER_VIEW_ENTRIES` (20,000) entries and
`MAX_OWNER_VIEW_BYTES` (32 MiB) counted on the entries written, admitted before a change adds one
(a change that joins what a view is owed is free) and counted again from the stored entries on a
reopen; a removal is never refused; at most `MAX_OWNER_LIVE_VIEWS` (32) live views per owner and
256 per conversation. A notification view is removed as `expired` when its `ttl` runs out
(`removeOwner` removes an owner's views as `owner-stopped`, `removeExtensionOwned` those of every
extension, `removeAll` every view as `conversation-closed`). The windows and ttls run on an injected `Schedule` (`({ callback, delayMs }) =>
cancel`; the default is a timer that never keeps the process alive), so a test drives them with
`manualSchedule` (`testing/`). `stop` writes what is owed and cancels the timers but writes no
`closed` entry: the views stay, so a reopened conversation shows what it showed.

What the registry bounds, and where it stops:

- **Entry size.** A change is admitted only when the `view_put` of the view it makes, measured at
  the widest stamp an entry can have, is at most the entry cap less a margin
  (`fitsViewPutAdmission`, in the protocol), so a put written later, a merge of patches that
  became a put included, always fits what a store keeps; one that would not is refused as
  `invalid_view` with `too_big` at `root`, and nothing is written. A `data` is checked by size and
  depth before any recursive parse, and a snapshot is a copy the caller may change.
- **Snapshots and the window.** A snapshot writes what each view is owed first and starts its
  window again, so its `rev` matches the entries that follow. That is at most one extra entry per
  view that has changes owed, none for one that has nothing owed, and the extra writes are the
  owner's own changes, counted against its budget: "one entry per 100 ms" holds between snapshots,
  and a client that asks for snapshots cannot write more than the owner changed.
- **Budget overshoot.** A change that joins what a view is owed is admitted for 0 bytes and settled
  at the entry's real size when it is written, so the bytes can pass the limit by at most one
  entry cap per window per view (about 2 MiB across 32 views); the next change is then refused.
- **CPU.** Each `put` and `patch` parses, folds and size-checks the whole view synchronously
  before it is coalesced (measured at about 0.7 to 1.4 ms for a 26 KB view and 1.0 to 1.6 ms for a
  47 KB one, of which the admission size check is 0.1 to 0.3 ms), so a flood of changes costs the
  loop that much each. A snapshot copies every view (about 70 ms for 256 views of 43 KB), so it
  should not be requested per frame. A reopen replays every stored entry (about 0.66 ms per patch
  entry), so a channel of 20,000 entries is seconds of synchronous work.
- **Callers.** The extension host calls `put`, `patch`, `remove` and `removeOwner` for an extension's
  `context.ui` (`@sheavly/extension`, wired by `createBackendHarness`), passing the extension's own
  name as the owner: the registry trusts the owner it is given, so the host stamps it and no
  extension can choose one. `removeOwner` runs as the host stops, drops or fails the extension (the
  end of the conversation's main session included), before the channel stops, so those views are
  written as `owner-stopped`. `removeExtensionOwned` removes every view an extension owns, as
  `owner-stopped`, and keeps the harness's: `createBackendHarness` calls it for a conversation
  reopened from storage, before the extensions activate, because an extension's state went with
  the process that held it (a crash, or an extension no longer installed), so its stored views
  would otherwise stay for ever and hold the owner's live-view cap. That cap is freed; the entry
  and byte budgets are not, since each removal is a written entry that counts against them, as
  the extension's puts after it do. Nothing calls `removeAll` (`conversation-closed`) yet: every view an
  extension owns is already removed as `owner-stopped` when the conversation closes, and the
  harness owner has no views until the built-in presenters (spec §15) put them. The harness owner is
  budgeted like any other owner. `NodeRegistry.ownsNode` answers which nodes an extension owns
  (the rule `emitEntry` holds it to), which is what a view's `node-entries` source is held to.

Given `windowOf`, the context window the main agent's next call runs against (read live), `attach`
also puts that window on the main agent's record before it has made a call (`seedWindow`): the
record holds `context: { window }` and no `used`, counts no call (`calls` stays 0, so the total does
too) and is replaced by the context of the first call that reports one (a call that reports no
tokens leaves the window as it was). It is re-read whenever the tree
tells a change to the main agent (its start, a reopened one's restore, and a model switch, which
records the model), and a window the protocol would refuse or none leaves it out. Sub-agents get no
seeded record: a node that has made no call has one only when it is a main agent that was told a window.

`SessionRegistry.setMessage` associates run feed activity with the originating user message.
New children inherit that identity; existing children keep it as the parent moves on. Correlation
is restored from the agent channels (from the stream of the earlier form only when there is no
tree to read). Error diagnostics retain selected, bounded fields and redact common
credential forms without serializing exception request objects.

`OutputBuffer` keeps at most 30 initial lines and 70 final lines within its character budget,
shortening each line to 1,000 characters with both ends visible. Omission markers label lost lines.

A task started with a `capture` (an `OutputWriter` from the conversation's output store) also keeps
its complete output: the registry appends every chunk, shows the log's reference and completeness
as `TaskInfo.outputLog` while it runs, and closes the log before the task settles, so a failed or
cancelled task's output stays readable. `formatTask` and the task-finished notice print the
`output_ref` and, when the preview is shorter than the log, tell the model to use `read_output` or
`search_output` instead of rerunning the command.

The capture also tells whoever follows it: `OutputWriter.follow(listener)` calls `listener` with
each chunk (`{ offset, text }`, the byte offset of its first byte) once it is stored, in order and
each starting where the last ended, never one that was dropped for a limit or a failed write
(`OutputFollowers` is the set of followers). A follower that registers and then reads the store
reads every byte once: what the read held that is also told is dropped by offset. A follower that
throws stops neither the capture nor the others. `TaskRegistry.followOutput({ nodeId, listener })`
follows the capture of the command or service a node is, and answers nothing for a node with no
capture; it is how the host serves a command's output as its node's channel. A command's or a
service's `closed` entry in `NodeChannelWriter` says how its output ended (`complete`, or
`incomplete` with the reason).

A task's `output` is that bounded preview: progress, never a result to rely on. A task whose result
is a document, such as a sub-agent's report, returns it as `report` from `run`. The registry keeps
it whole, outside `OutputBuffer` and outside `TaskInfo`, so no limit applies and no task event
carries it; `TaskRegistry.report(id)` reads it, and `formatTask` shows it in place of the output.

`formatTask` prints what the model reads of a task through `task_status` and `control`. The
command and the error are lines written by whoever started the task (an
extension names its own work), so each prints as one escaped line (`escapedLine`, as a notice does):
no tag that closes an envelope and no line break that starts a header of its own. That makes a
multi-line command print on one line, joined by spaces. The output and the report are bodies whose
line breaks are content, so they keep their lines and have their tags swapped (`escapeTags`), as
`read_output` and the notices do: what a command printed or a sub-agent wrote cannot close an
envelope. The notices also fence them; a tool result needs no fence, since it is already data. A
list (`outputChars: 0`) prints headers only.

The loop releases finished tasks itself: before each model call (so once per model step, not once
per prompt), after the notices are in history, it calls `releaseFinished(sessionId)`, so a long-lived conversation's `TaskRegistry` does not grow.
A released id is unknown to `get`, `report` and `list`; `isReleased(id)` tells it from one that
never existed, though `group()` refuses both alike (`unknown_task`). The same step releases a delivered
sub-agent's session: `SessionRegistry.releaseAgent(id)` removes the ended sub-agent and the
sessions under it, and returns false rather than throwing when one is still open or the id is a
main session or already gone. `release(id)` is the throwing form (`session_running` if any is
still open). Both announce each session as `session_released` and drop its inbox, last tokens and
message ids. `isReleased(id)` tells a released id from an
unknown one, a write to it throws `session_released`, and `releasedStarts()` lists them with their start times for readers of
stored history. The main session is never released, and a reopened conversation restores all of
its sessions. `TaskRegistry.release(id)` removes a task that finished and was reported, or was cancelled by
the agent (`cancel`), with its output and report, and returns false for one still running or not yet reported;
`releaseFinished(sessionId?)` does it for every such task the session owns. Held or ready-but-undelivered group members
cannot be released, including cancelled members; after delivery, each member can be released.

- [Sessions](docs/sessions.md): the session tree, messages and steering, the run feed and the in-process observers.
- [Migration](docs/migration.md): the transform of a stored agent channel to the item form, and the builders of the channels of a conversation stored before the channel layout.
- [Approvals](docs/approvals.md): how a tool asks the user, and how a UI answers.
- [Scoped services](docs/scopes.md): the narrow session and task services an extension gets, and the grants each checks.

## Known gaps

- The terminal's replay (`apps/terminal`, `replay --summary` and `--json`) does not yet understand
  `views` entries, so it counts each as an invalid line until the terminal issues add them.
