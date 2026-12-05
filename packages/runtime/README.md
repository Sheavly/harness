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
(`cancel`, what `cancel_task` calls) remains silent: its caller knows. `cancelByUser(id)` is the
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
| `sessions/`  | `SessionRegistry`: the session tree, inboxes, the SSE `stream`, and one ordered stream of every session (`publish`, `subscribeEntries`), kept in memory or written to a store, and the run feed beside that stream, never in it: the events and the items a loop makes in one ordered, synchronous feed with a queued re-entrancy rule (`publish`, `publishItem`, `subscribeRun`; `RunFeed`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `nodes/`     | `NodeRegistry`: every node of a conversation, of any kind, its lifecycle through the one status machine, a log per channel. `NodeChannelWriter`: stores each node's channel, and for an agent always in the item form: its completed items (one `item` entry each, `format` on the `opened` entry, in place of the events they replace, which the loop still publishes and the writer hears and does not store, and an item too large for an entry kept as a header) and the loop's other events (an `event` entry each, one too large to store kept as a marker), tells its followers (the items in progress too, as live events), closes the ones a stopped server left as `lost` and leaves one of a form it does not know. `NodeCommands`: resolves a node id to what a command to it reaches, and cancels or messages it                                                                                                                                           |
| `tasks/`     | `TaskRegistry`: background tasks a run waits for, checks on and cancels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `approvals/` | `ApprovalRegistry`: requests a UI answers with `respond`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `migration/` | `transformAgentChannel`: the pure, streaming transform of a stored agent channel of the earlier form (events) to the item form, with the old-to-new cursor map of the cursors a caller names and `rewriteSpawnedAt` for a child's `opened` entry. `AgentChannelMigration`: moves every agent channel of the earlier form of one conversation to the item form, once and as a unit (two streamed passes, the children's `spawnedAt` moved with their parents, a channel that cannot be read, and every channel below it in the `spawnedAt` chain, left as it was), which the host runs when it reopens the conversation. `PreChannelBuilder` (`pre-channel/`): builds, from a conversation stored before the channel layout (its stream and history, read lazily through factories), the channels the layout has (the tree, a channel for each session, command and service, stamped with the stream's write order) for `createChannels`, with a report of what it found |
| `locks/`     | `KeyedLocks`: serializes changes per string key, so two changes to one key never overlap; it knows nothing about what a key names                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `usage/`     | `NodeUsageLedger`: what each node's model calls used, and the total, as the usage channel stores it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `output/`    | `OutputBuffer`: bounded first/last lines and shortened long lines for process and task previews                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `errors/`    | `SessionError`, `TaskError`, the approval errors, and `errorMessage` / `isMissingPath`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `testing/`   | Fakes for tests: sessions, approvals, `startTaskTool`, `useKeyedLocks`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Docs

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
`UsageChannelWriter` are each a `StoredChannel` plus what tells it entries, and both are a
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

Given `windowOf`, the context window the main agent's next call runs against (read live), `attach`
also puts that window on the main agent's record before it has made a call (`seedWindow`): the
record holds `context: { window }` and no `used`, counts no call (`calls` stays 0, so the total does
too) and is replaced by the context of the first call that reports one (a call that reports no
tokens leaves the window as it was). It is re-read whenever the tree
tells a change to the main agent (its start, a reopened one's restore, and a model switch, which
records the model), and a window the protocol would refuse or none leaves it out. Sub-agents get no
seeded record: a node that has made no call has one only when it is a main agent that was told a window.

`SessionRegistry.setMessage` associates stream activity with the originating user message. New
children inherit that identity; existing children keep it as the parent moves on. Correlation is
restored from the stored stream. Error diagnostics retain selected, bounded fields and redact common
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

`formatTask` prints what the model reads of a task through `task_status` and `cancel_task`. The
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
message ids. Entries already in the combined stream stay, and a subtree filter still matches them
(the registry keeps each released id and its parent). `isReleased(id)` tells a released id from an
unknown one, a write to it throws `session_released`, and `releasedStarts()` lists them with their start times for readers of
stored history. The main session is never released, and a reopened conversation restores all of
its sessions. `TaskRegistry.release(id)` removes a task that finished and was reported, or was cancelled by
the agent (`cancel`), with its output and report, and returns false for one still running or not yet reported;
`releaseFinished(sessionId?)` does it for every such task the session owns. Held or ready-but-undelivered group members
cannot be released, including cancelled members; after delivery, each member can be released.

- [Sessions](docs/sessions.md): the session tree, messages and steering, streaming to a UI.
- [Migration](docs/migration.md): the transform of a stored agent channel to the item form, and the builders of the channels of a conversation stored before the channel layout.
- [Approvals](docs/approvals.md): how a tool asks the user, and how a UI answers.
- [Scoped services](docs/scopes.md): the narrow session and task services an extension gets, and the grants each checks.
