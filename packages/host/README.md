# @sheavly/host

The services one run shares: `createHarness` makes the session, task and approval registries and
starts the main session, around the provider a UI picked (with `onModelCall` seeing every model
call). It adds no tools or hooks and reads no settings: a UI decides what a run includes and
composes it on these services. No UI, no project on disk.

```ts
import { createHarness } from '@sheavly/host/host/host.helper';

const harness = createHarness({ provider, title: prompt });
// harness: { provider, instructions, sessions, mainSession, tasks, approvals }
```

| Module           | What it holds                                                                                                   |
| ---------------- | --------------------------------------------------------------------------------------------------------------- |
| `host/`          | `createHarness`, and its `HarnessOptions` and `Harness` types                                                   |
| `instructions/`  | `SystemPrompt`, `composeSystemPrompt`: base, extensions' sections, then extras                                  |
| `run-services/`  | `runServices`: the services behind the keys `@sheavly/extension` defines                                        |
| `conversation/`  | `createConversation`: one conversation across prompts, in one session                                           |
| `conversations/` | `Conversations`: the live conversations a host serves, by id, and kept ones                                     |
| `errors/`        | `ConversationsError`; scope errors `ScopeArgumentError`, `ApprovalToolNotContributedError`, `ChildRunningError` |

A UI the user keeps talking to wraps the harness in a conversation: each prompt continues from
the history so far, in the same session, idle between prompts until `close`. A failed prompt
keeps the user's message and completed tool work, rather than rolling back history while leaving
the tool effects on disk. A prompt ends when the model finishes, even while background tasks or
sub-agents run; only `await_tasks` keeps it open. When finite work finishes while the conversation
is idle, it starts a run itself (no new user message) so the model sees the notice; that run's
events reach every UI through the channels, and `conversation.stop()` stops it. `send`
through `Conversations` first asks such a run to end (`settleWake`), so a user's line is the next
prompt. Services never wake it: their notice reaches the next prompt. It wakes as often as work
finishes: an app that wants a limit sets `maxConsecutiveWakes`, and `onWakeCapped` tells it when
that limit keeps a notice waiting for the user's next prompt. A `summary` option (`SummaryOptions`,
`@sheavly/core`) is handed to every prompt's run, so the loop summarizes the history when the
context nears the window; the host never picks a summarizer, the app does.

```ts
import { createConversation } from '@sheavly/host/conversation/conversation.helper';

const conversation = createConversation({ harness, run: streamAgent, tools, hooks });

for await (const event of conversation.send(prompt, { signal })) render(event);
await conversation.close();
```

A prompt cannot be given more text while it runs. `conversation.yieldPrompt()` asks the running
run to end as `completed` at its completion point instead of waiting on ungrouped work (finished
results reach the next prompt). A run held on `await_tasks` ignores the yield until its grouped
tasks have settled and the model has finished. It returns `false` for an idle or stopping run
(`true` even when a hold ignores it), and closed conversations throw `session_ended`. `close()`
does not end the main session: it stops the running prompt and waits for its run to end (at most
`CLOSE_SETTLE_MS`, so the run still ends with its `done`, `interrupted`), cancels background work and
the main session's waiting approvals (first, so a pending approval cannot hold the settle), and
leaves the main session `idle` under its node, which a reopen goes on with. Each step runs even if
an earlier one throws, and the first error is thrown. A run that ignores its abort past
`CLOSE_SETTLE_MS` can still start work after the close: nothing refuses it (a known limit). An app that must stop what it opened for the conversation does it in
`LiveConversation.dispose` (the backend stops its extensions there), not on the main session's end.
`conversation.state` says what runs (`idle`, `prompt` or `wake`, moved only along
`CONVERSATION_RUN_TRANSITIONS`), and `whenIdle()` waits for it to end.

A UI sends what the user types with `Conversations.submit`, which answers at once: the prompt
starts when nothing runs, or waits in the conversation's queue (`PromptQueue`), which yields what
runs and starts the next line once it has ended. While a line waits, or a prompt prepares its
skills, finished work starts no run of its own (`deferWakes`): that prompt delivers it. A line
leaves the queue only once it has started. The conversation reads the runs it starts, so their
events reach every UI on the channels, with an entry on the tree channel for each change to the lines.
Lines kept with a stored conversation are parked when it is reopened, until the user sends the
next one; so is a queued line a stop reached while it prepared its skills.

A prompt may carry `attachments` (`AttachmentInput`s: inline base64, or the reference of a file of
this conversation). The host stores them before anything else happens, whether the prompt starts or
waits (`ingestPromptAttachments`, `conversations/attachments.helper.ts`), with the run's
`LiveConversation.attachments` (`{ types, store }`, the same the app gave `createConversation`):
at most `MAX_ATTACHMENTS_PER_MESSAGE` files and `MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS` of
inline data, and a media type the run does not take, counted before any byte is decoded, and the
declared size of the message (inline data plus the stored size of the files it names) held to
`MAX_MESSAGE_ATTACHMENT_BYTES` before the first put; then each file is checked by its attachment
type and stored (`ingestAttachments`, all or nothing: every file is checked before the first is
stored, and what a later failure or an abort finds already stored is deleted again). A prompt that
fails (an `AttachmentError`: `unsupported_type`, `invalid_attachment`, `quota_exceeded`,
`not_found` for a reference that is not this conversation's; `ConversationsError` `bad_request`
when the conversation keeps none, or when the prompt was stopped, or its request went away, while
its files were stored) has made no history entry, no channel entry and no run, and has left nothing
in the store: a prompt whose run could not start after its files were stored (the conversation
closed meanwhile) deletes what it stored too, never a file a message holds. Storing goes through
the `IngestGate` (`ingest-gate.service.ts`, used by `PromptFiles`): a conversation stores one
prompt's files at a time, in the order the prompts came, and the host at most
`MAX_CONCURRENT_INGESTS` (4) across all of them; the rest wait first come, first served, and stop
waiting when their signal aborts. A prompt with no files never waits. The user message
holds the `StoredAttachment` references and the `run_started` entry of the agent's channel
(`attachments`) and the title say what the files were: a prompt of only attachments has an empty
`text`, and its title and display text are the files' names, types and sizes (`describeAttachments`,
`@sheavly/protocol/attachment/attachment.utils`), never blank. History and the channels carry
references, never bytes. A new conversation cannot be started from history that holds attachments
(`bad_request`): a reference belongs to the conversation that stored the file.

A file can also be stored on its own, ahead of any prompt: `Conversations.uploadAttachment({ id,
file, read, signal })` stores one file through the same type check and quota as a prompt's
(`PromptFiles.upload`, `conversations/upload.helper.ts`) and returns its reference; the file stays
with the conversation whether or not a prompt ever names it. The body is read first, in a reader
stage (`BodyReaders`, `body-readers.service.ts`) ahead of the ingest gate: `read` is called only on
its turn, one body per conversation at a time and `MAX_CONCURRENT_BODY_READS` (8) across the host,
first come, first served, each wait ending with the `signal`. Only once the body is in memory does
the upload take its ingest turn, so a stalled client holds a reader and never an ingest slot or its
conversation's turn. A reader is kept until the ingest slot is won: at most 8 bodies are being read
or waiting for a slot and `MAX_CONCURRENT_INGESTS` (4) being stored, 12 files of 32 MiB at worst.
The idle timeout and the deadline of a body belong to the transport's `read`; the host bounds how
many uploads it holds (`MAX_UPLOADS_PER_CONVERSATION` 8, `MAX_UPLOADS_IN_FLIGHT` 64, from the
moment it takes one up until it ends): one past either is `ConversationsError` `busy`, before `read`.
The bytes go to the store as they are (`ingestAttachmentBytes` in core, an internal input that is
not part of the protocol's schemas), with no base64 round trip. A media type no type takes is
`unsupported_type`, a conversation that keeps no attachments `bad_request`, and one whose storage
failed `storage_failed` (as `send` refuses it), all before `read` is called. A `signal` that aborts
(the request went away) at any point leaves nothing stored and rejects `bad_request`, whatever
`read` threw.
`readStoredAttachment({ live, ref })` (`conversations/upload.helper.ts`, with `Conversations.get(id)`
for `live`) returns a file's record and bytes; a reference that is malformed, unknown, deleted or
another conversation's is one `not_found` with one message.

What the model sees is told, not enforced. `attachmentNoticesOf` (`conversations/attachment-notices.helper.ts`)
names the attachments of a line that the live provider will not take natively and the core
presents as a placeholder (`isCoreMediaType`, `nativeTypesOf(harness.provider)`; a file with a
text form is never named); a line that starts carries them as `attachmentNotices` on its
`prompt_started` and on the answer to a `started` prompt, judged as it starts, and
`Conversations.details` reports `model.native` from the same provider each time, so it follows a
model switch.

A queued line with attachments is stored at enqueue time, so the queue, `queue.json`, the queue
updates and the channels hold only references (`queuedAttachments`, one list per line; `attachments`
on `prompt_started` and `prompt_refused`) and a quota or validation error reaches the sender when
the line is queued. When the line starts, its references go to the run as they are, with no second
ingest, but each is looked up in the conversation's store once more as the line starts, so a queue
read back from `queue.json` that names a file this conversation does not have (hand-edited, or
another conversation's) is refused (`prompt_refused`, `bad_request`) and never starts a run with a
dangling reference. The queue owns the files its lines freshly stored (`QueueOwnership`): a line
removed, cleared, edited away or refused, or one the queue could not take after its files were
stored (the conversation closed or the queue filled meanwhile, `add`), has them deleted unless a
message or another waiting line names them; a line that only named a stored file owns nothing, and
a line that starts hands its files to the user message. A file a message or line holds is never
deleted, and where ownership is unsure the file leaks rather than goes: the moment another prompt
or line resolves a reference to an owned file (a prompt's or a new queued line's lookup,
`onReferenced`, in the same synchronous step as the lookup and before any later await) the queue
stops answering for it for good (`QueueOwnership.release`), since that prompt may hold it in a
message before the history shows it. So a file named by a second line, a kept line's edited-away
sibling or an immediate prompt stays in the store when its first line is removed, until the
conversation is deleted; a reference to a file the queue is deleting at that moment is refused
`not_found`. `handOver` likewise drops a file from the owned set even if a waiting line names it
(that file was released already when the line resolved it). A prompt sent with `send` whose run
is stopped before anyone reads its events is ended on its own, and takes back the files only it
stored that no message names (`onAbandoned`); a start that fails after the run began ends the run
first. A file that cannot be taken back when an abort stopped the store is told to
`onPromptFailure`. Ownership is in memory: lines a restart restores own nothing, so their files are
never deleted on a guess, and files orphaned by a crash or restart (stored, never part of a
message or queue line) are not recovered: there is no sweeper, because the store can neither
list nor collect. Deleting the conversation removes them. A follow-up could add
`AttachmentStore.list` and an unreferenced-file collection when a conversation opens. A
prompt with files waits in the `IngestGate` per conversation, while a later text-only prompt
never does, so it can start before an earlier prompt with files that still waits there (ingestion
awaited before queueing already, so the order was never held across the two). `setQueue` takes
`queuedAttachments` too: each reference is looked up in this conversation's store, so a client's
claim about a file (size, type, facts) is never kept and another conversation's reference is
`not_found`. `queuedPrompts(id)` returns the lines with their attachments (`queue(id)` only the
texts). A queue holds at most `MAX_QUEUED_ATTACHMENTS` references.

`submit` answers with the ids of what it made (`PromptSent`): the main agent's `node`, which carries
every run, and the `messageId` of the user message the prompt is. The host gives it when it accepts
the line: a prompt that starts at once is given its id before it starts, and a queued line gets its
id from the queue, which keeps it beside the line (never stored: lines a reopen restores get new
ones) and hands it to the run when the line starts. A client's edit of the queue (`setQueue`)
keeps the id of a line it leaves, makes one for a new line, and says which lines it dropped.
`callConversationAction({ live: conversations.get(id), extension, action, body, signal })`
(`conversations/action.helper`) calls an action an extension of the conversation serves
(`LiveConversation.actions`, an `ExtensionActions` the app builds from what its extension host
merged) and answers its JSON: the body and the answer are validated by the action's own schemas, a
conversation with no actions is `not_found`, and the rest is an `ExtensionActionError`
(`@sheavly/extension`: an unknown extension or action, a refused body, a failed action), which the
transport maps. It is a helper, not a `Conversations` method, because that service is at its line cap.
`cancelNode({ id, node })` and `messageNode({ id, node, text })` command a node by
its id: a command, a service or a sub-agent is killed and waited for, the main agent is stopped as
`stop` does and is the one node that takes the user's message. `cancelNode` answers `{ ended }`:
whether the process had exited within the wait (the main agent is only signalled, so false). A
user's cancel is reported to the agent that started the node as a finished task. They resolve the
node first (`NodeCommands`, runtime) and refuse as `ConversationsError`: `not_found` for a node the
conversation never had (another conversation's, one never made, an id of no node's shape),
`node_ended` for one that ended (released ones too, and the nodes a reopened conversation could not
go on with, by the counter the reopen read from the store; the main agent and the sub-agents it
went on with are live under their own ids), `bad_request` for what its kind cannot do,
which includes messaging a sub-agent, as only the agent that started it may, and `cannot_queue` for
a message to an agent whose inbox is full.

A host serving several conversations (the HTTP server, or a UI in-process) keeps them in a
`Conversations`, built on a function the app gives that composes each one (provider, tools,
hooks, skills, and the `run` it reports: workspace, models and trust, for `details` and
`useModel`). The server only turns requests into these calls, so in-process and remote UIs
behave the same:

```ts
import { Conversations } from '@sheavly/host/conversations/conversations.service';

const conversations = new Conversations({ create: (options) => buildConversation(options) });
const id = await conversations.start();
// Starts at once, or waits behind what runs; the runs' events come on the channels.
await conversations.submit({ id, prompt: { text: 'hi' } });
// An in-process UI that reads one prompt's events itself, when nothing else runs:
const { events } = await conversations.send({ id, prompt: { text: 'and then?' } });
```

A coding UI adds `createCodingExtension` (`@sheavly/coding`) to the run built on this.

The harness composes domain-neutral instructions, then the sections the run's extensions
contribute, then the app's own. `instructions` in `HarnessOptions` adds the app's extras;
`baseInstructions` replaces only the generic core (an empty string omits it) and wins over an
extension's replacement, which is refused. `omitInstructionSections` is the app's way to use an
extension without its prompt text: it lists section names (the ones extensions declare in their
manifests' `instructions`) and the reserved `BASE_INSTRUCTIONS_SECTION` from `@sheavly/extension`
for a replacement base. A name nothing contributed throws an `UnknownInstructionSectionError`
listing the available ones, so a typo is never silent; a value that is not an array of non-blank
strings throws an `InvalidOmitInstructionSectionsError`. The option controls only the declared
instruction sections. An extension's tools, hooks, notices and any section whose name the app does
not know are not covered, and an extension can still infer an omitted section from the composed
text: to remove an extension's influence, leave the extension out. The text is composed at each read (`harness.systemPrompt`
takes what the extensions contributed once, after every one has activated; `INSTRUCTIONS` reads it
live, so it holds them only for a read made after that), so with no contributing extension it is
exactly the generic core and the app's extras.
The default stays compact: task scope, approval/data boundaries, yielding for required background
results instead of polling, concise communication, dedicated-tool preference, read-before-edit and
self-contained delegation. Conditional git/GitHub guidance requires explicit commit authorization,
inspection before commits and PRs, and separate publication permission; it forbids configuration
changes and bypassing hooks. It contains no repository-specific conventions, tool mechanics or
model-specific overlays.
Conversations read `harness.instructions` at each prompt by default. An explicit conversation `instructions`
string remains a complete override, including an empty string. Direct loop callers pass
`instructions: harness.instructions` themselves. See [instruction composition](docs/harness.md#instruction-composition).

`await conversations.useModel({ id, modelId, effort? })` changes one conversation's selection.
The app restores that model's remembered effort when omitted. Switches for one conversation are
serialized; a failed switch rejects its caller but does not block a later one. The main session
and stored index retain the selected effort. Reopening passes the saved model/effort pair to the app,
not the profile's more recent preference.

**Keeping conversations.** Give `Conversations` a `store` (`ConversationStore`,
`@sheavly/core/store/`) and every conversation is kept as it runs: its channels go to the store
through the `storage` the host hands `create` (`channels` for `createHarness`, `keepHistory` for
`createConversation`), its history is written when a prompt starts and when it ends, and an index
entry says its title, model and whether it is open or closed. `listStored()` lists past
conversations (`listStored({ search })` those whose title has it, ignoring case), and `reopen(id)` brings one back under its own id, continuing from its history: its
channels are numbered on from their last stored entries, a tool call that never returned gets a
placeholder result, and the main agent and the sub-agents that were open come back `idle` under the
ids they had (one that was running has the outcome `interrupted`; `readRestoredAgentHistories`
repairs each one's history the same way and `keeper.resumeAgentWith` appends the placeholders once;
one whose history cannot be read, or is over `MAX_RESTORED_AGENT_HISTORY_ENTRIES` entries or
`MAX_RESTORED_AGENT_HISTORY_BYTES` of JSON (reading stops as soon as it is), is not gone on with and
is told as `agent_history_unreadable`; at most `MAX_SCOPE_CHILDREN` sub-agents are gone on with,
parents first (ordered by depth, whatever the stored order), and the rest, with everything under
them, are not read at all; the histories read together are held to the `total` of
`RESTORED_HISTORY_LIMITS` (50,000 entries, 64 MiB measured as UTF-8), and once that is passed the
sub-agents not read yet are told the same way.
The report a completed sub-agent owes is read from the history already read, never again, and any
other is read through the same bound, at most `MAX_OWED_REPORT_READS` per reopen: one over a
bound, or past that number, is left owed like a failed read, told as `agent_report_owed`).
The sub-agents wait for the first extension with `sub-agent:create` that asks to take them over
(`ChildSessionScope.adoptRestored`); what it does not adopt stays claimable by a later call. A
sub-agent continued after a report of it was delivered owes a report for each run its history
shows: one for a run that ended in a final reply, and one for each run the process ending cut off,
the latest or an earlier one that was then continued (`reportsExpectedOf`, `cutContinuedRuns`),
counted against the notices that name it. A run a correction stopped is told from one a restart
cut by the tool result the loop writes for a call the stop cut short (`isStoppedToolResult`); a
correction that left no mark is counted as cut off, so one interrupted notice may be owed that was
already silenced, which is safer than losing one. A sub-agent
whose report never reached the history gets an `agent-report` notice appended (its report read back from its
stored history, empty for one that did not complete), which the model sees at the next prompt;
reopening starts no run. A completed sub-agent whose stored history cannot be read is not given a
guess, since the notice is stored and the next reopen would find it delivered: a history with no
entry is `interrupted` with an empty report; a history the store proved damaged (`StoreError`
`damaged`: a gap in `seq`, a line that is not JSON or a record, a line past the cap) is `failed`
with a fixed text saying its stored history could not be read and its report is lost, and is told
to `onStoredChannelsProblem` as `agent_report_lost` with the sub-agent's session; any other store
failure (the disk refusing the read) writes no notice, leaves the report owed so the next reopen
tries again, and is told as `agent_report_owed`. `deleteStored(id)` removes a stored conversation for good, through the
store's `delete`: it waits for one that is closing, refuses one that is live or being reopened
(`ConversationsError` `conversation_live`: close it first), and answers `not_found` for one the
store does not keep, so a second delete is `not_found`. A delete and a reopen of one id never
overlap (`StoredAccess`): a delete that arrives during a reopen is refused. A reopen that arrives
while the delete is still checking wins, and the delete is refused as being reopened; one that
arrives once the removal has started waits for it and finds nothing (`not_found`).
`renameStored({ id, title })` gives a stored conversation a title of its own in its index only
(`titleSource` `user`; the store's `rename`), under the validation `rename` uses (`bad_request`),
and leaves its `updatedAt`, which a live `rename` moves. It refuses one that is live, being
reopened or being closed (`conversation_live`: its keeper writes the index, so `rename` is the way)
and answers `not_found` for one the store does not keep. `StoredAccess` runs two renames of one id
in turn (the last wins), has a reopen that arrives during one wait for it, and orders a rename and a
delete of one id as they began. A reopen of a conversation whose index title is a user's gives its
main session that title, so every place it is shown agrees. `migrateStored(id)` gives a conversation
stored before the channel layout its channels, or one that has agent channels and no tree its
tree, without reopening it (`StoredAccess`, through `StoredOperations`): it runs only the
pre-channel migration, so no live conversation, agent, history entry or repair is made and the
stream and outputs are not touched, and the index keeps every field (its `updatedAt`); the histories
are not touched either, but for the format chain's last step, which writes a history that holds a
notice in an older shape once, at that first access and before any writer exists, with the original
kept beside it as `<history>.before-5` (a second name of the same bytes, or a copy where the file
system cannot link). A conversation the store let through un-upgraded stays as it is until the
server restarts: the step is not asked again while a writer may hold the history. The host's history readers keep the mapping of the old
shape until the layer that removes the workarounds. The format chain of the store the backend
gives the host writes `format.json` (version 5) and also
converts the conversation's agent channels of the earlier form at that first access, rewriting them in
place (keeping the originals in `channels.before-items/`, and naming what it could not read in
`channels.unreadable.json`), which the reopen's own migration then finds done, and renames the `mode` of
an index an older version wrote to `effort` with the same value, in one durable atomic replace of
the file (a failed write does not refuse the conversation: it opens as it is, at version 3, and the
step is tried again later).
EVERY conversation with a readable index and no damaged history ends at `format.json`
`{"version":5}` after its first access, whatever the call: a write to every such conversation
folder. A folder with no index and no history is never stamped, one with a damaged history stays
at 4, and one with a damaged index stays at 3 (or unstamped), asked again at each call
(a listing, a read of `format.json`, a parse of the index). For a conversation already in the item
form with an index in today's shape, this step changes nothing else. A conversation that has channels whose item model step fails is
answered `failed` (a closed reason), where it was answered `has_channels`. Apart from that the answer
does not change: only an upgrade that
gave the conversation its channels or its tree counts as `migrated` (the app tells the host's watch only
that part, which the backend's `CHANNEL_LAYOUT_VERSION` names), so one that already had them stays
`has_channels`, and the command's lines are what they were. It
answers `{ outcome, reason? }` (`migrated`, `has_channels` (it has a tree), `nothing_to_migrate`
or `failed` with the closed reason the reopen's failure has; a failure leaves no channels, so the
next call or a reopen tries again) and tells `onStoredChannelsProblem` as a reopen does. It waits
for a close, a delete or a rename of the id that began first, refuses a live conversation or one
being reopened (`conversation_live`), and answers `not_found` for an unknown one; a call while one
runs joins it, and a reopen, a delete or a rename that comes after waits for it.
`migrationProgress(id)` answers `{ state: 'idle' }` or `{ state: 'running', phase, done, total? }`:
`planning` has no total (the builders' pass over the stream comes first), then `writing` has
`total` the channels to create and `done` the channels written whole (the entries each channel will
hold are not known beforehand for an agent's, so the unit is channels); it holds numbers only and
is gone when the migration ends. Neither call lists the store: they read the one conversation's
index (`ConversationStore.get`), so a bulk migration of thousands costs the same per conversation.
The app gives a conversation's main session a title (the backend's is
`Conversation`), and the host replaces it once, from the first prompt: the first line of what the
user typed with something in it (a prompt's `parts` as typed, a skill as `/name`, never the
expanded skill text), with escape and control characters removed, white space collapsed and cut at
a word boundary to `MAX_CONVERSATION_TITLE_CHARS` (80); characters that draw nothing are removed,
and only the first 4,096 characters of a prompt (1,000 of a line) are read. A conversation started
from `messages` takes its first user message when that gives a title; a prompt with nothing left to
title leaves the title, and the next one may set it. The session and the stored index both change,
so `list()`, `details()` and `listStored()` agree, and a reopen keeps it. A conversation stored
with the default title (`Conversation`) is titled when it is reopened, from the first user message
of its history; one whose history has none (a conversation closed before any prompt) is titled by
its first prompt after the reopen, and one never reopened keeps the default. Each conversation
has a title source, `default` (untitled), `prompt` or `user`, kept in its index entry as
`titleSource` (an entry stored without it reads as `default` for the default title and `prompt`
for any other): only a title still `default` is set by a prompt, and `canRetitle` says which
sources an automatic title may replace (`default` and `prompt`). `rename({ id, title })` gives a
live conversation a title of its own: the title must be what `conversationTitleSchema` accepts
(one line of plain text, not blank, no character that draws nothing, at most
`MAX_CONVERSATION_TITLE_CHARS` code points), else `bad_request` with a message that never repeats
it; the session and the index follow (`titleSource: 'user'`, even for the title it had), a title
a user chose is never replaced by an automatic one, even when it is exactly `Conversation`, and
`not_found` is for a conversation that is not live. The title is never logged or reported to the app's callbacks. If the
history or index cannot be written (the keeper's failure, which `recover` retries before a prompt
is refused), the conversation takes no more prompts (`storage_failed`) instead of carrying on
unrecorded. With no store, nothing is kept and everything behaves as before.

Each node's channel is kept through `storage.channels` (`createHarness`'s `channels`): the agents',
commands' and services' own logs, written as the conversation runs, from the run feed. They are the
conversation's record: a conversation has no `stream.jsonl`. A write that fails is announced once
as `storage_failed` and ends no run; that channel takes no more entries until a reopen starts new
writers (a writer that failed does not recover), and the conversation goes on and takes its next
prompt: a channel is derived from what the keeper stores, so only the keeper's failure refuses one.
One disk that fails several channels is announced once, by its cause. A `storage_failed` that
cannot be published is told to `onStoredChannelsProblem` as `announce_failed`, with the
conversation's id alone. `reopen` first moves the agent channels
stored before items (no `format` on their `opened` entry) to the item form, once and as a unit
(`AgentChannelMigration`, `@sheavly/runtime`; the originals are kept by the store, and reopening
again finds nothing to move). A storage failure of that does not stop the reopen: it is announced
as `storage_failed` (its reason only, never what was stored), the conversation is served with
its channels as they were; channels that could not be read stay in the earlier form and are
announced, as a count. The store remembers the unreadable channels, with each channel's size and
modification time (`ChannelMigrations.noteUnreadable`), and a failure only when retrying cannot
cure it (a store's `invalid`, an unexpected error that is a bug): that one is tried again when a
channel changes. A quota or an I/O failure is not remembered, and the next open tries again, as it
always did: a failure that retrying can cure (`quota`, `failed`, an I/O error) is not recorded, so
a conversation whose migrated channel is over the channel size limit repeats both passes at every
open, as it did before the record existed; only a failure retrying cannot cure is recorded. A
record of another revision of the migration is not trusted, so a release that changes how a
channel is read reads again what an earlier one found unreadable. A record that matches a channel's size and modification time makes the migration skip
reading it, so an outside repair that keeps both leaves the channel unmigrated until it changes;
the record can only make the migration read less. The announcement is made when the record is
first made or changes: a reopen that only skips channels an earlier one found unreadable, or a
migration that failed with every channel as it was and was remembered, says nothing on the feed
and does not read them again. The open waits for one migration. The constructor's
`onStoredChannelsProblem(problem)` hears each of these (`StoredChannelsProblem`:
`migration_failed` with a store's reason or an error's name and whether it was remembered
(`recorded`), `unreadable` and `skipped_known_unreadable` with at most a few node ids and the
count, `migration_skipped`, `restore_gaps` with the sessions a restore from the channels could not
put back and the sessions whose channel it could not read (counts, once per reopen), and the three
of a conversation stored before the channel layout described below), for the app to log with the
conversation; it carries no message,
path or stored text, and one that throws, whatever it throws, does not stop the reopen. Then `reopen` closes every node channel the
stopped process left without a `closed` entry as `lost`, in the item form, before the conversation
has a node of its own, and only once: reopening again finds them closed. The order is: read the
conversation (the sub-agents it may go on with), move the channels to the item form
(`migrateStoredChannels`), read where each candidate's channel stands
(`NodeChannelWriter.readStoredAgents`), drop every candidate whose channel cannot be continued
(closed, empty, an unknown form, byte-counted, unread because the migration failed) and every
session under it, told as `agent_channel_unreadable`, and only then close the other channels
(`closeLostStoredChannels`, with `keep` the final set). A dropped agent is `lost` in its channel
and the tree and ends as a session; the ones kept are continued by their writers. Listing the stored
conversations migrates nothing. That repair is best effort: a channel the store
cannot read or close (a damaged file, a failed disk) is left as it was, and the conversation still
reopens. They are announced together as one `storage_failed` on the reopened conversation's feed and tree,
naming how many and the first reason, so thousands of damaged files do not flood it; a channel that
stays damaged is announced again on each reopen. A `reopen`
of a conversation that is still being closed waits for the close to finish its writes.
`Harness.nodeChannels` is the writer, which `close` waits for.

In the backend the store the host gets already runs the format chain, whose first step is this
migration and whose second gives a conversation with channels and no tree its tree, at the
conversation's first access. `migrateStored` asks the store to make the conversation current first
(`ConversationStore.makeCurrent`: the chain for the store the backend gives, nothing for a store
that keeps no versions), and only then runs the host's own migration, a second line that finds
the channels and the tree the chain made (`has_channels`); a conversation the chain refuses is
refused as it always was, and one it fails on storage answers `failed` with the closed reason.
While `migrateStored` migrates a conversation, `FormatWatch` carries the chain's
progress and its finished upgrade from the store (which the host cannot import) to the migrate slot,
so `migrationProgress` and the command's counts still work.

A conversation stored before the channel layout has a stream and a history and no channels, and
`reopen` gives it its channels first of all (`migratePreChannelConversation`), before it reads the
tree, the write order or the node numbers, so it goes on from the migrated set: a new main agent
past the migrated node ids, the tree never closed, the order past the migrated stamps and a usage
channel that starts at the reopen. It acts only when the stream has an entry and either
`channels(id)` is empty or the conversation has channels and no `tree` (one with a tree, and one
with no stream, are left alone), inside the reopen's serialised section, so two reopens of one
conversation migrate once. A conversation with agent channels and no tree (stored before the tree
channel existed) is given its tree and nothing else: `ExistingChannelsTree` (`@sheavly/runtime`)
reads the sessions the stream says as the fallback restore reads them and writes them as nodes
named by the channels that already hold their work (a session is the channel whose first entry
started at the same time, by the same call; one no channel names gets a node named by its session
id), with their session ids and a release for each released session, and `addChannel` adds that one
channel whole or not at all; the other channels are never read beyond their first entry nor
changed, and it is told as `pre_channel_migrated` with one channel and no counts. For one with no
channel it builds the set with `PreChannelBuilder` (`@sheavly/runtime`) from the stream (`streamForMigration`, which skips the events the schema no longer knows and
counts them as the warning `skipped_entries`, a count only: the labels are in the builders' report, never in what is told to the app; a stream of nothing but skipped entries is `nothing_to_migrate`) and `userMessagesForMigration`, and
creates it with `createChannels`; the originals are never modified. A failure of any kind never
stops the reopen: the conversation reopens as it was stored, and the app is told through
`onStoredChannelsProblem` (`pre_channel_failed`: a closed reason, a builder's, a store's or
`unexpected`, the problems the builders had counted and the time taken, never a message, a cause or
anything stored), and the feed says so once with a fixed sentence. `pre_channel_started` is told
before the work, which can take minutes for a long conversation, and `pre_channel_migrated` after
it with the number of channels, the counts of what the builders found and the time taken: the host
has no live conversation to announce on yet, so these are for the app's log. Whether a failed migration is
tried again follows from what the failed reopen leaves. A conversation that had no channel gets
channels of its own from that reopen, so a later open leaves it alone unless its `channels/` folder
is removed. One with agent channels and no tree is decided from the listing at every open
(`preChannelNeed`): a failure that left no tree (a damaged stream, which refuses that reopen as the
fallback restore always did, or a bulk migration) is tried again and told again as
`pre_channel_failed`, while a failed reopen that still opened goes on from the stream and writes a
tree of its own, which then counts as one. A tree file that is empty or damaged also counts as a
tree: the migration never repairs it. A conversation whose agent channels cannot be matched to
sessions without guessing (a channel that fits two sessions, or two channels of one session that
opened at the same time) fails with `ambiguous_channels` and no tree, and an agent channel whose
first entry cannot be read is left off the tree and counted as the warning `channels_unmatched`
(a count only). The migration of the earlier-form channels retries a transient failure, since its
conversation already has channels it can leave in the earlier form. A throw after the set was
created (counting what the builders found) is never told as a failure.

A reopen of a conversation that has channels restores its sessions from the tree, the agent
channels, the histories and the index, and does not read its stream (`readStoredConversation`
calls `SessionRegistry.readRestoredLog` with the stored tree, after the migration above for a
conversation stored before the channels, which is the one reopen that reads the stream). A conversation
the runtime made has no stream; one stored by an earlier release keeps the one it has, read only, and
nothing appends to it. A conversation with no usable tree (a failed migration, a tree that cannot be gone on from)
is restored from its stream, as before. Sub-agents whose nodes carry no session id (channels written
before the id) are restored as lost: not live sessions, no report owed, counted in `restore_gaps`; the
main agent gets a new id, written from then on (the stream's older entries stay under the old id).
The sessions come from every agent node the tree channel ever held, not from the tree's bounded view,
so a conversation with thousands of commands keeps its old sub-agents. A stream with a gap, or with
lines of a retired form, reopens and takes a prompt as any other: nothing writes to it, so nothing
recounts it. A conversation restored from its stream (the fallback) writes new, empty agent
channels for its sub-agents, so the reopen after it has no last tokens for them, and a tree that
holds its ended sub-agents and the sessions it released, so that reopen restores the same sessions. `restore-compare.helper.ts` restores a conversation both ways and compares
what a registry shows of each (`observeBothRestores`, `compareRestores`): it is a development
comparison, not a runtime feature, and it is importable (as every `*.helper`, `*.utils` and `*.types`
of the package is, by the file-kind wildcard exports) so the backend's tool can use it;
`restore-differential.test.ts` runs it over a conversation the runtime ran, a migrated one, a
pre-channel one and one whose tree dropped nodes, and it prints
only `equal` or `different`, the fields that differ and counts, never what a conversation says.

The lint rule `storedLogConfinement` keeps `src/conversations` from calling
`SessionRegistry.readStoredLog`, apart from `restore-compare.helper.ts`, so the reopen cannot go
back to the stream. `apps/backend/src/compare-restores.ts` runs the comparison on a copy of a real
conversation.

The conversation's **tree channel** is kept beside them (`Harness.treeChannel`, a
`TreeChannelWriter`): what exists (each agent, command and service opening, changing and ending),
what waits for the user (an approval, with the node that asked), and the conversation's notices
(its queue, a line starting or refused with the message id it was accepted with, a storage
failure). The
host tells it the notices through `publishQueueUpdate`, which puts each queue change on the tree. `await conversations.tree(id)` is the tree as it stands (`TreeSnapshot`), with the
cursor to follow from, for a client that connects late; it is the same tree a replay of the whole
channel gives. Closing the conversation stops the writer and does not close the channel, which a
reopen goes on from: the nodes the stopped process left open that the reopen does not go on with
(commands, services) are closed as `lost` and its waiting approvals given up, and one
`server_restarted` entry says so (the lost nodes by id and kind, bounded, and the number of
approvals given up; revived agents are not counted); the agents it goes on with are not opened
again, and a `node_updated` is written only for one that changed (a cut-off run, now idle). A reopen
that finds nothing unfinished writes none. A client built before the entry cannot read a tree replay that holds it,
and a release without the entry cannot go on from a stored tree that holds one (it tells
`storage_failed` once and does not extend the tree); a client skips an entry type it does not know.
A stored tree channel the reopen cannot go on from is not written and is told
once as `storage_failed`; `tree` then answers `storage_failed`. A write failure of a node channel or
a channel of the conversation itself is announced once per cause, since they share a disk; it
refuses no prompt, and a reopen starts new writers.

The conversation's **usage channel** is kept beside the tree's (`Harness.usageChannel`, a
`UsageChannelWriter`): what each node's model calls have used, and the total, counted once from the
loop's `usage` events by the runtime's `NodeUsageLedger`. `await conversations.usage(id)` is the
usage as it stands (`UsageSnapshot`), with the cursor to follow from; `usage` answers `not_found` for
a host that keeps nothing and `storage_failed` when the channel could not be stored, as `tree` does.
A reopen goes on from the stored channel (`readStoredConversation` reads it with the tree), so the
total still covers the earlier nodes. The main agent's record carries the provider's context window
before its first call (`createHarness` gives the writer the provider's live `contextWindow`, which is
where a backend's `CONTEXT_WINDOW` override already is, and a model switch changes), so a UI can show
how large the context will be before the first reply.

The conversation's **views channel** is kept beside them (`Harness.viewsChannel`, a
`ViewsRegistry`, [runtime](../runtime/README.md)): the views a UI draws, as keyed trees of catalogue
components, checked against the catalogue's bounds before they are written, coalesced to one entry
per view per 100 ms and budgeted per owner. `createHarness` makes one for a conversation that keeps
its channels; it is the object the extension API of a later issue will put views through, stamping
the owner. It is served as a channel by name (`from: snapshot` gives every live view with its
`placedAt`) and stored as `channels/views.jsonl`. Closing the conversation writes what each view is
owed and stops the registry without removing the views: `readStoredConversation` reads the stored
channel (`resumedViews`, with what each owner has written, so a reopen is no way past a budget), and
the reopened conversation folds to the state it had when it was closed. `views` is reserved with
the other channel names, so an extension cannot be named it.

The tree, usage and views are held together as the conversation's
own channels (`Harness.conversationChannels`, a `ConversationChannels`): the subscription, the hub
(which flushes the ones a request names before it lists the channels) and the lifecycle (which stops
them all and reads every failure) serve a channel of it by its name, and `harness/conversation-channel-confinement`
keeps the subscription code from naming the tree.

**Following a channel.** `await conversations.subscribe({ id, request })` serves the channels a
`SubscribeRequest` names: the stored history each position asks for (`start`, `now`, `tail:n` or
after a cursor), then each entry the writer stores from then on, as the frames of
`@sheavly/protocol`'s `SubscribeFrame` (`for await (const frame of subscription.frames())`; the
caller `close`s it when done, whether or not it read). It follows each channel before it reads the
store and joins the two by the entry's place in its log, so none is missed or sent twice. A channel
is the conversation's own only if its store lists it: another conversation's node, an unknown id and
the tree or usage channel of a conversation that keeps none all answer `not_found` with one message.
The tree and usage channels are served like any other, and from `snapshot` each sends its view as
one frame first (counted against what the conversation holds, not against the 8 MiB of history,
since the writer holds it in memory), then the entries after its cursor, none missed or repeated. A request that
claims to answer approvals (`approvals: true`) counts as a listener of the conversation's approvals
from the moment it is accepted until its subscription closes, so a tool that asks meanwhile waits for
an answer instead of being refused (`no_listener`); the listener is given back on every way out, a
refusal included, and a request that makes no claim registers none. A request is
refused before anything is read for a position its channel cannot be asked for (`bad_request`), and while reading
for a cursor it does not hold (`cursor_out_of_range`) or history over 8 MiB, never cut
(`bad_request`); a conversation serves at most 64 subscriptions (`too_many_subscriptions`), and its
subscriptions hold at most 128 MiB together for consumers that have not read it: history that does
not fit is refused the same way, and a live frame that does not fit, or a consumer more than 1,000
frames behind on a channel, cuts that channel off (`end` with `cut_off`, and the cursor to resume
after) while the others go on. A channel whose storage failed, or that no writer has, ends as
`failed`; a conversation that closes ends its node channels with their `closed` entries and its tree
channel as `failed` (the writer stopped; the channel itself stays open). An aborted
`signal` given to `subscribe` stops the reading of history, so a client that left costs no more.
What the writer stores while the history is read is kept up to 1,000 events and 1 MiB of their JSON
for a channel, and not counted against the pool; past either the channel is cut off when joined.

**Earlier history.** `await conversations.historyPage({ id, query, signal })` (`SubscriptionHub.page`,
`readHistoryPage`) is the page of at most `limit` entries just before `query.before` on the tree
or a node's channel (or any of the conversation's own that numbers its entries), oldest first:
how a client that only read the end of a history reads the rest.
A numbered channel's cursor is its entry's place, so the store seeks to the entry before the page
and the read stops when the page is whole (nothing of the log is read beyond it), whatever the
channel's length. It follows nothing, so it is no subscription, but while it reads it takes one of
the conversation's 64 connections and what it holds is charged to the pool its subscriptions
share (`MAX_HELD_BYTES`), given back when the page is returned or the read ends: pages asked at
once cannot hold more together than they may (`too_many_subscriptions`, ask again). A channel
that counts bytes (a command's output) is `bad_request`; so is a page over
`MAX_SUBSCRIBE_READ_BYTES` of JSON, refused and never cut, for the client to ask for fewer; a
`before` no entry has is `cursor_out_of_range`, a
channel the conversation does not have `not_found` (one message), and an entry the contract does
not know `storage_failed`. An aborted `signal` stops the read.

**Items in progress.** The host gives its writer a run source (`NodeChannelWriter.attach`'s
`run`: the sessions, whose `subscribeRun` feed tells the writer events and items in the order the
loop made them), so an agent's channel is in the item form (one `item` entry for each
completed item, and `format` on its `opened` entry; this is the only form the writer writes. A
conversation stored by an older release has its channels moved to it when it is reopened, and one
that could not be read stays in the earlier form, which older releases wrote, and is served as it
is) and also carries `live` frames: an `item_started` and the coalesced
`item_delta`s the writer tells (`@sheavly/runtime`'s `live` channel events), which have no cursor,
count against the pool like any frame and are cut off by the same 1,000-frame limit; the `end`
frame's cursor is the newest frame that has one. Every subscription start of such a channel, a
resume by cursor included, is told the items in progress (`openItems`) after its history and before
what the writer stored while it was read: each one's `item_started` and, for a message with text,
one `item_delta` at offset 0 with all the text so far, taken at that moment so it holds what was told
while the history was read, which is dropped, not kept. A channel whose history ends in `closed`, a
conversation's own channel and a command's output are told none. A channel left in the earlier
form was written by an older release, so no writer is behind it: it sends no `live` frame and has
no snapshot.

**A command's or a service's output** is the channel of its node: the stored channel is `opened` and
`closed`, and the host makes the `output` entries between them. It reads the output store by byte
offset in pieces of at most 16 KiB (cut between characters, each with its `offset`, its cursor the
offset after it), then follows the capture, which tells each chunk once it is stored
(`TaskRegistry.followOutput`), and sends what is stored within 100 ms as one entry. The two are
joined by offset (`OutputTail`): a told chunk the read already held is dropped or cut at its byte, so
none is missed or sent twice (a chunk that starts beyond a gap cuts the channel off, and nothing
follows an `end`). A cursor `b<n>` is the bytes from `n` and never sends `opened` again; `tail:n` is
the last `n` bytes. The history is charged like any other: a read that cannot fit the request is
refused, never cut, before it reads anything when even three bytes to a character of JSON would
not fit and after reading up to the budget otherwise (ask from a cursor or a tail; history is not paged, so
a position more than about 8 MiB behind the end cannot be resumed from). What the capture tells
while the history is read is kept up to 1,000 chunks and 1 MiB for a channel, and not counted
against the pool. A consumer that does not keep up is cut off and reads the rest from the store;
each subscription encodes the output for itself. The `closed` entry comes after all of the output,
at its end, and says how it ended (`complete`, or `incomplete` with the reason). Output may hold
secrets: whoever reads the channel reads all of it.

## Idle sub-agents

`runServices` makes one internal `IdleAgents` per call, shared by every extension's `child-sessions`
scope: the sub-agents' running set and an idle-since clock (seeded at a reopen from the stored time,
else from now, a stored time kept within the agent's life). Beside it sit a never-forget check
and `closeForgettable({ id, ownerId, reason, ... })`, which closes an idle agent and its subtree
only for the session that started it (`not_owner` otherwise) and only when nothing is owed. The
check is stricter than the scope's own `close`: any non-idle member, an ended descendant not
released yet included, refuses. After a successful close `closeForgettable` writes each closed
agent into a `ClosedAgents` record (the newest 256 node ids, in memory only, so a reopened
conversation starts empty), which the `nodes` service reads through `closedReason` for the owner
and its ancestors. `IdleLimits` calls the close: it keeps an owner to its cap of idle sub-agents
(the `maxIdleSubAgents` option of `runServices`) and makes room at the child and node limits, always
closing the least recently active first, and only what the same extension's scope started. An `IdleSweeper` closes the sub-agents idle past a time (the `idleSubAgentTimeoutMs` option, off by default) on an `unref`ed timer that the run's `signal` stops, and once at the start for a reopened conversation. They are host-internal, not an extension API. See [the run services docs](docs/run-services.md).

## Docs

Normal prompts sent with `send` have stable UUID `id`s, persisted in history and attached to the
channels' entries as `messageId`. The ID is assigned before the resume update, so even early failures can be
linked to the right prompt. Providers never send these IDs to the model.

- [The services a run shares](docs/harness.md): what `createHarness` makes, and how a UI composes
  a run on it.
- [Scoped run services](docs/run-services.md): the per-extension services extensions read
  (`session-info`, `child-sessions`, `background-tasks`, `node-control`, `output-reader`,
  `output-capture`, `attachments`, `model`), the grant each method checks and what each leaves out.
