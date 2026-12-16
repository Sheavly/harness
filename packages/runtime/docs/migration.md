# Migrating a stored agent channel to the item form

`transformAgentChannel({ channel, entries, named, mintItemId? })` (`migration/`) turns the entries of
an agent's channel of the earlier form (loop events, no `format` on `opened`) into the entries of
the item form. It is pure: no store, no files. `AgentChannelMigration` (below) runs it over a
conversation's stored channels, which the storage format chain runs at a conversation's first
access (the host runs no migration of its own). The earlier
form is what releases before items wrote: the channel writer never writes it any more, so this
transform and the readers that take both forms are all that read it. Its tests build old logs with
`EarlierFormWriter` (`testing/earlier-form-writer.fake.ts`), a test-only writer that stores the
loop's events as those releases did.

```ts
const { entries, result } = transformAgentChannel({ channel, entries: stored, named });

for await (const entry of entries) await write(entry); // new cursors s0, s1, … with no gap

const { map, dropped, unmapped } = result(); // complete only after `entries` ended
```

- `named` are the old cursors the channel's children name as `spawnedAt`. `result().map` holds those
  and no other, old cursor to new. `rewriteSpawnedAt({ opened, map })` moves a child's `opened`
  entry through it and says `rewritten`, `absent` (no `spawnedAt`) or `unmapped` (left as it was,
  for the caller to count).
- `mintItemId` makes the id of each new item (a random UUID by default).
- Memory does not grow with the log: the text of the message being merged (at most 8,192 code
  units), the calls of one turn waiting for a result (at most `MAX_PENDING_STARTS`, each only its
  header) and the map of the named cursors.

## What each old entry becomes

| Old entry                                                                                          | New                                                                                                                                                                                           |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text_delta`                                                                                       | Adjacent entries of one `messageId` are merged into message items of at most 8,192 code units, cut at a code point, reason `completed`, `messageId` kept                                      |
| `reasoning`                                                                                        | A reasoning item                                                                                                                                                                              |
| `tool_result`, `task_running`                                                                      | One tool item at the result's place; its `turn` is that of the start it pairs with, or the count of `turn_end` entries of the run when none waits                                             |
| `tool_call_started`                                                                                | Dropped when its result comes; an `interrupted` tool item (header only) when it never settled                                                                                                 |
| `event_omitted`                                                                                    | A result or task stub that names its call: an omitted tool item (no description); one with no call is anonymous (see below); a start stub is a start; others cannot be placed and are counted |
| `tool_batch`                                                                                       | Dropped                                                                                                                                                                                       |
| everything else (`opened` with `format`, `updated`, `run_started`, `usage`, `turn_end`, `done`, …) | Unchanged but for the cursor                                                                                                                                                                  |

A message item is yielded where its run of text ended, before the entry that ended it. Items are
built with `itemEntry`, so each fits an entry as the writer makes it; one it refuses is counted
(`item_refused`) and the channel goes on.

A call waits for its result across its turn's `turn_end` (the loop releases results after it). It is
`interrupted` when a later turn's first call, `run_started`, `done`, `closed` or the end of the log
comes first. A repeated provider call id pairs with the first waiting start of that id. The turn
count (the `turn_end` entries of the run) starts again at `run_started`, `done` and `closed`, so a
log from before `run_started`, whose runs end only with `done`, numbers each run's turns from 1.

A result or task stub with no `call` (older releases wrote them for a too-large `tool_result`) is
anonymous: it says only that some call's result was large, and the loop releases results as the
tools finish, not in call order. So:

- With exactly one start waiting, the stub settles it at once: an omitted tool item at the stub's
  place, built from that start's header (id, call id, name, description, turn), its
  `omitted.result` the stub's size.
- With no start waiting, the stub is dropped and counted (`unplaced_stub`).
- With several waiting, the stub is deferred: only its size is kept (at most `MAX_PENDING_STARTS`
  sizes; one past that is dropped and counted). A result that carries its call id still settles its
  own start first. When the waiting starts are flushed (a later turn's first call, `run_started`,
  `done`, `closed`, the end of the log, or the bound evicting one), the oldest of the starts still
  waiting, as many as there are deferred sizes, each become an omitted tool item with the sizes in
  order, at the flush position, reason `completed`; the rest are `interrupted`. A deferred size no
  start is left for is dropped and counted.

The cost of an old log: with several unfinished large results, the call shown with the large
result may be the wrong one of them, never with a wrong status, and the item count and the results
that carry their call id are unaffected.

## Cursors

Entries are numbered from `s0` with no gap. An old cursor that does not survive (a merged text entry,
a dropped batch or start) maps to the first entry written at or after it. A named cursor that is
malformed, of a byte channel, or past the channel's end is left out of the map and counted in
`unmapped`.

## What it cannot read

A log whose entry is not an object with a channel, cursor, time and type, names another channel,
starts with something but `opened`, has a cursor that is not the next one, has an `opened` entry
past the first or an entry after `closed`, or already names its form, is unreadable. `entries` ends
with a `ChannelUnreadableError` after the entries before it were yielded, and `result().unreadable`
says why and where. The caller discards what it wrote and keeps the channel as it was. Other odd
entries are dropped and counted (`dropped`): a replaced event that is not what the loop sends, a
start stub that names no call, a result stub that names no call when no start waits or no call is left for it, and a stub of
text or reasoning.

## Migrating a conversation's stored channels

`new AgentChannelMigration({ store, id }).run()` (`migration/`) moves every agent channel of the
earlier form of one conversation to the item form, as a unit, through the store's
`migrateChannels(id)` (`ChannelMigrations`). The format chain runs it at the conversation's first
access, before the conversation has nodes or writers and before the repair of lost channels at the
reopen, so what that repair closes as `lost` is closed in the item form (a call that never settled
is already an `interrupted` item). It returns a `ChannelMigrationResult`: `migrated`,
`rewritten`, `unreadable`, the totals of `dropped` and `unmapped` by reason, `redone`, `skipped` (the
channels it did not read this run, see "What is remembered") and `skippedAfterFailure`.

1. **Look.** The conversation's own channels (`tree`, `usage`) are not looked at. Each other
   channel is read for its first entry only, and the read stops there. An `opened` entry of an
   agent node with no `format` makes the channel a candidate. An `opened` entry of any other kind of
   node (a command, a service) that names a parent (`spawnedAt`) makes it a child to move. Anything
   else (a channel that already names a form, a first entry that is not `opened`, a node with no
   kind, a first entry the store cannot read) is left alone and not reported: it cannot be told
   from a channel that is no agent's, and the repair of lost channels, which reads it next,
   reports a damaged file. With no candidate it returns at once and touches nothing, so the check
   on every later open is one read of one entry for each node channel.
2. **Name.** Every `spawnedAt` that names a candidate adds its cursor to the cursors that
   candidate's transform keeps a new position for.
3. **Dry pass.** Each candidate is read through the transform and its entries discarded, to learn
   its map of old cursor to new and whether it can be read. A channel the transform cannot read
   (`ChannelUnreadableError`, or a failed read of one of its entries) is left out and listed in
   `unreadable`, with the reason; the others go on.
   Then, before anything is built, the tree of every unreadable channel is left out too: all
   its other channels, agent, command or service, listed in `unreadable` (so the host's one
   announcement counts them with the unreadable ones). A tree is the channels linked by
   `spawnedAt` under one root, a channel with no parent (or whose parent is not looked at). Each
   root starts a tree of its own and each tree is decided alone: a conversation that was
   reopened has several, one for each main agent. A
   descendant of the unreadable channel (its `spawnedAt` chain reaches it) is `parent_unreadable`;
   every other channel of the tree (its ancestors, its siblings, their descendants) is
   `linked_unreadable`. A chain that loops, or names itself, is a tree of its own with what hangs
   off it, all `parent_unreadable`; the walks visit each channel once, so they end.
4. **Replace.** The candidates read and transformed again (item ids are minted again: the maps
   hold none), and the children whose parent was migrated, with only their first entry changed, in
   one `replace`. A child's `opened` entry is moved through its parent's map (`rewriteSpawnedAt`),
   whether the child is an agent, a command or a service, and one that names a position the parent's
   new log does not have is left as it was and counted in `unmapped`.

The passes are two because a child's first entry names a position of its parent, and only the
parent's complete map says where it went: the parent has to be read to its end before its children
are written. Nothing holds a log: each is streamed twice, and what stays in memory is the maps of
the cursors named.

A `StoreError` of the replacement (a quota, a failed disk, an invalid log) rejects `run`, with the
conversation as it was or, after the first original was moved, with the store's marker, and the host
announces it, keeps the failure (`keepFailure`) and goes on. The next run finds the marker and finishes the job: the channels are
exactly those of the marker (`pending()`), no others (the originals an earlier finished run kept,
which `originals()` also names, are not redone and are not touched), read with `readOriginal`, which
reads the live log of one whose original is not kept yet;
a channel that cannot be transformed any more is carried over as it was, so no original is lost,
and the replacement runs even when nothing is left to transform. Finished, the next run finds no
candidate.

An agent channel that stays in the earlier form (unreadable) is reported by every run (it is read
again only when it changed: see "What is remembered"), and it holds back its whole tree, in both
directions: a link (`spawnedAt`, a child's position in its parent's log) is never left naming an
old position of a parent that was renumbered, because an original that is kept is never replaced
again. Migrated apart, a child would keep its link when its parent is repaired and migrated later,
and the link would then name another entry; a parent migrated apart would renumber the link its
unreadable child keeps. So no channel of the tree is migrated or rewritten: they stay in the
earlier form, unchanged byte for byte, and are reported (`parent_unreadable` for the descendants
of the unreadable channel, `linked_unreadable` for the rest). The readers take both forms, so the
conversation is served as it is. When the channel can be read on a later open, the tree migrates
together, each link moved through its parent's map. Another tree of the conversation migrates as
usual. A redo is not affected: it replaces exactly the channels of its marker. The hold is
decided after the dry pass, so it applies to a `known_unreadable` channel too. The walks are
memoised per channel, so the work is linear in the number of channels, however long a chain is.

The cost is honest: a healthy channel that is held is still read by the dry pass at every open,
until its tree can migrate, since only unreadable candidates are recorded (see "What is
remembered").
Replay and the stored listing never run this: the readers take both forms.

Any error of the run, a `StoreError` or not, is caught by the host, which announces it with a
fixed sentence (once: not again while a kept failure is skipped; for one that is not kept the sentence says the next open tries again) and serves the channels as they were. The migration puts no stored content in a log,
an announcement or an error message; its errors carry channel names (which are node ids) and paths.

## What is remembered

The dry pass reads every candidate in full, so a conversation with a channel that cannot be read
(a 4 GB log with a damaged last line) would pay for that read at every open. The store keeps a
record beside the conversation (`unreadable()`, `noteUnreadable()`, `statChannels()` of
`ChannelMigrations`): the unreadable candidates, each with the size and modification time it had.

- **Skip.** In a run that is not a redo and has candidates, `run` reads the record and the stat of
  each channel before the dry pass. A candidate whose size and modification time both equal the
  record's is not read: it is listed in `unreadable` with the reason `known_unreadable` (not one of
  the transform's own reasons) and in `skipped`, and its descendants are held back as for any
  unreadable channel. A channel that changed in either is read again.
- **Write.** After the dry pass the record is the set of unreadable candidates (those the
  transform could not read and those carried over as known) with their stat now. It is written
  only when that set or a stat differs from what is kept, and a run with no unreadable candidate
  removes a record that is there. A held channel that was read fine (a descendant, or one linked to
  an unreadable channel) is not unreadable and is not recorded.
- **Failure.** When the host catches a failure of the whole run that retrying cannot cure (a
  `StoreError` of reason `invalid`, or an unexpected error that is a bug) it keeps it
  (`recordMigrationFailure`: a reason or error name, never a message, and the stat of every node
  channel). The next run that is not a redo and finds every channel with the same stat does nothing
  and returns `skippedAfterFailure: true`; a change of any channel, an added or a removed one, runs
  it again, and a run that gets through replaces the failure with what it found. A failure that can
  pass (a `quota`, a `failed` disk, any other reason) is not kept, so every open tries again, as
  it did before the record existed; a reason the store gains later is not kept either until the
  host names it.
- **Never read in a redo.** A run that finishes an earlier one reads the originals it kept for
  exactly the channels it began with, whatever the record says, and does not skip by it. When it
  gets through it removes a record that is there, a failure kept by the run it finished included.
- **Too many.** A record that names more channels than the store allows (`MAX_MARKER_CHANNELS`) is
  not kept, and one that is there is removed: the channels are read at the next open. It never
  fails the migration.
- **Only reading is skipped.** A record never decides what is replaced: a skipped channel stays in the
  earlier form, and what was read is migrated as ever. A record that is wrong (edited by hand, or
  kept for a log that was changed back to the same size and time) costs a channel left in the
  earlier form or a read, never data. One that cannot be used is no record, and the channels are
  read; one that cannot be written is not an error.
- **Revision.** The record is stamped with `UNREADABLE_RECORD_REVISION`, and a record of any other
  revision is read as if there were none: every channel is read, and the next write replaces it. A
  release that changes how a channel is read or migrated bumps the revision, so what an earlier
  release found unreadable (or a failure its transform raised) is read again, since the channels
  themselves never change. The constant's comment says when to bump it. The store keeps the number
  as it was given and does not look at it.
- **Best effort at the end.** The removal of a record after a redo that succeeded never fails
  `run`: the migration has already succeeded and the record is only a hint, so an error of reading
  or removing it is dropped.
- **Time is not a trigger.** Nothing retries after a while: a channel is read again, or a failed
  migration is tried again, when a size or a modification time changes.

## Not all or none

The new logs are all written first and then replaced one channel at a time. A failure after the
first move leaves a mixed state: some channels in the item form, some in the earlier form, both
read meanwhile. The next open finishes the job from the originals. The originals are kept in
`channels.before-items/` and are lost only if that folder or the marker is deleted by hand. The
marker is trusted only when it is a regular file of a bounded size listing valid, unique node ids;
any other marker is unusable (see the store's design).

## Known limits

- An open waits for the migration to finish; there is no timeout. It waits for one migration, once
  per conversation. An unreadable channel and a failure that retrying cannot cure are recorded and
  not tried again until a channel changes; a quota or an I/O failure is not recorded and is tried
  at every open. That is a known cost: a failure that retrying can cure (`quota`, `failed`, an I/O
  error) is not recorded, so a conversation whose migrated channel is over the channel size limit
  repeats both passes at every open, as it did before the record existed. Only a failure retrying
  cannot cure is recorded.
- A channel that cannot be read, and every channel of its tree (linked to it by `spawnedAt`),
  stays in the earlier form. A recorded failure does too. Both are recorded with the size and modification time of the
  logs, and read again only when one changes.
- A channel written after it was recorded is read once more even when it was not repaired. A record
  that matches a channel's size and modification time makes the migration skip reading it, so an
  outside repair that keeps both leaves the channel unmigrated until it changes: the record can
  only make the migration read less.
- A failure is announced on the conversation's stream when it is found or changes, and the host
  also tells the app, which the backend writes to the conversation's log.
- A cut-off last line of a stopped server is trimmed only by the repair that runs after the
  migration, so a channel with one is migrated at the next open.
- The originals double the disk use of the migrated channels, for as long as the conversation exists.

## The item model step of the format chain

The same migration is the third step of the storage format chain, `ItemModelForAgentChannelsStep`
(`format-steps/item-model-for-agent-channels/`, version 2 to 3): at a conversation's first access
the decorated store runs it, and `format.json` is then `{ "version": 3 }`. It wraps the live
`AgentChannelMigration` (freeze on demand, as the steps before it): the content hash pins the step
folder, not the migration it wraps, and the golden output of the step on the
`v2/event-form-agents` fixture is the guard for what the migration writes. The host's reopen no
longer converts agent channels: it reads what the chain made, and a conversation the chain stops
before this step is refused (see "The refusal").

**An unreadable agent channel does not stop the step.** The migration is partial by design: a
channel it cannot read (`ChannelUnreadableError`: an entry that is not an entry, a log of another
channel, a cursor that is not the next one, a first entry that is not `opened`, an `opened` past the
first, an entry after `closed`; or a read the store failed in the middle of the log) stays in the
earlier form, is named in the record `channels.unreadable.json` (`UnreadableRecord`: names, sizes
and modification times, no stored text), and holds back the readable channels linked to it by
`spawnedAt` (`parent_unreadable`, `linked_unreadable`: not named in the record, since they read
fine). The conversation opens all the same, because the readers take both forms. Under "a failed
upgrade refuses to open" a step that threw for it would turn one corrupt agent channel into a
conversation that cannot be opened, so the step finishes: it converts every channel it can, the
record names the ones it could not, and the version moves to 3. Version 3 therefore reads "every agent
channel is in the item form, but for the ones the record names and the ones held back with them". So
"unreadable" means damaged data in the log, never a limit of the step: an entry the transform does
not place is dropped and counted, not unreadable.

What the last layer (removing the tolerant readers) must keep until a conversation's earlier-form
channels are repaired or given up: the readers that take an agent channel with no `format` on its
`opened` entry (`nodes/item-entry.utils.ts`, the `format` of the channel entry schema being
optional); the tree builder's read of an agent channel's first entry in either form
(`ExistingChannelsTree`); the repair of lost channels, which closes a node channel in whichever form
it is in (`NodeChannelWriter.closeLost`); the earlier-form entries the client and the terminal's
replay draw (`event`, `event_omitted`, `lastSeq`); and `AgentChannelMigration` with its record, which
is what converts such a channel when it can be read again. A conversation whose record names no
channel and whose version is 3 is in the item form throughout, except for the channels held back
with a named one, so a last layer that wants to drop those readers has to decide first what becomes
of the named and the held channels (repair them, or say they are lost).

Version 3 does not mean every agent channel is in the item form: `satisfied` is only "a tree exists".
Unnamed event-form channels of the half form (channels, no tree, no stream, read as 3) are no longer
converted by anyone (the host's reopen migration is gone): they read as unreadable at the reopen and
are dropped from it, and the tolerant readers stay until the layer that makes the readers
current-only. A conversation stuck at version 0 or 1 is refused. An agent channel left in the event
form, because it was unreadable or because a transient read failure kept the step from converting
it, is NOT converted later: the earlier host path retried it at every reopen, while the chain stamps
3 once and never revisits. The reopen reads such a channel as unreadable (`agent_channel_unreadable`)
and `closeLost` still runs for it; what the last layers do with a conversation at version 3 that
still holds one (convert it when it can be read again, or declare it lost) is theirs to decide. A
channel whose first entry is damaged or empty is in the same case: the step does not name it either (it cannot tell it
from a channel that is no agent's), so it is neither converted nor in the record, and the repair of
lost channels is what reports a damaged file.

`applies` is true when the marker `channels.migrating.json` exists (a cut-short replacement: the step
resumes it from `channels.before-items`) or when the conversation has a tree
and an agent channel whose first entry is `opened` with no `format` that the record does not name
(the record counts only for a channel whose size and modification time are as the record saw them).
It reads the first entry of each channel but the conversation's own, through the narrow port
(`readChannel`), and closes each reader; a first entry that is damaged (not JSON, not an entry) or
an empty channel is the migration's rule too: not an agent's, left alone, not named, never a
refusal. A first entry the disk refused to read (a store failure that is not damage) says nothing
about the channel: it is not due and not satisfied, so nothing is stamped and it is asked again at
the next access. `satisfied` is true when there is a tree and no head failed to be read: asked only
after `applies` said no, it means every agent channel is in the item form or the record names the
rest, and the version moves to 3 with no run and no check. A conversation with no tree is not
stamped (the detector reads one with no tree and no stream as version 3 or 4, so the step is
asked only for one stamped 2 with no tree, which is the tree step's to answer). `verify` checks
what the run changed: each channel it converted starts in the item form, every channel it changed
(those, and the commands and services whose `spawnedAt` it moved) has its original kept in
`channels.before-items`, and no replacement is left unfinished; a channel the run left in the
earlier form is not checked. The step remembers the channels the run converted from `run` to `verify`
of the same call, for one conversation at a time; a run whose progress callback threw remembers none.

What can still refuse a conversation, as the framework says it (`upgrade_failed`,
`step_check_failed`): the replacement itself failing (a quota, a failing disk, an invalid log), which
leaves the conversation in the earlier form, or `unfinished` after the first original was moved, so
that the next run resumes from the originals; a marker whose originals cannot be found; a result
that does not pass `verify`. A failure the migration kept with the conversation (`failure` in the
record, "nothing changed since") is dropped before the step runs: under the chain the framework
remembers a failed upgrade by what the folder looked like, and the step is given a fresh try. A run
that still found one (the record could not be rewritten) throws instead of stamping a conversation
it did not try. Before the chain a failure of the replacement opened the conversation in the earlier
form; it now refuses until the replacement can run: the same rule as the steps before it, and the one
behaviour change of this step.

The framework's memory of a failed upgrade keys on the files a step reads (`UPGRADE_EVIDENCE_FILES`:
the marker, the index, the stream, the histories) and on the channel logs: the sorted names that
end in `.jsonl`, each with its size and modification time, never the `channels` folder's own time.
A replacement that fails after it wrote its temporary logs (`channels/<channel>.replace`, which is
not a log) and removed them again leaves that key as it was, so a persistent failure (a quota) is
answered from memory and the dry pass is not repeated at each access; a channel changed, added or
removed is seen at once, and the memory expires after a minute, so a lifted failure is retried.

**A conversation the chain stops for.** A step that does not apply and is not satisfied stops the
chain for that conversation, and a step that is not optional refuses it (see "The refusal"). One
stuck at version 0 or 1 (a stream with no entry, no index) never reaches this step: it is refused,
not converted by anything else. That is the decision, not an extension of the contract: a step that
ran regardless would stamp a version the earlier steps have not reached, and the contract's rule
that the version is never ahead of the data would need an exception.

The cost of the step for a conversation already in the item form (every conversation that was
opened by an earlier release): one listing, one read of the first entry of each channel but
the tree and the usage (closed after it), and `format.json` written; no channel is read to its end
and none is written.

## The index effort step of the format chain

The fourth step, `IndexEffortStep` (`format-steps/index-effort/`, version 3 to 4), makes the old
read-time mapping of a conversation's `index.json` a step: an older index holds `mode` where today's
holds `effort` (the same four values, `low`, `medium`, `high`, `extreme`, so no value is mapped), and
the step renames the key. The host's keeper wrote the new form at the next save of the index; the
step does it once, at the conversation's first access.

- **Frozen shapes.** The step folder holds its own zod copies of the old index and of today's
  (`index-effort-forms.validator.ts`), and imports no live schema and not `legacy-effort`. The
  written form is frozen too: the live index schema may change, and a check against it would then
  drift with it. The pin test (`index-effort-pin.test.ts`) fails a folder that imports a validator
  of another folder or reaches any live runtime code (it reaches none), and a hash pins the folder's
  content; the golden output is the index the step writes on the fixture `v3/old-index`, byte for
  byte.
- **What changes, and what does not.** Only the key `mode` becomes `effort`, at the same place among
  the keys and with the same value. Every other key (`updatedAt` and `title` above all, so the
  conversation keeps its place in the listing; `titleSource`, ids, workspace, profile, model) is
  written as it was read, from the parsed file itself, never from a re-serialised record. The file is
  replaced whole through the port (`replaceJsonDocument`: a temporary file beside it that is synced,
  one rename, then the folder synced, as the other steps' replacements are), in the format the
  store writes (two-space indent, a final newline), so the bytes are what the keeper would have
  written at its next save. About two thousand indexes can be rewritten in a short while, so the
  sync is not optional: without it a power loss after the batch could leave an empty `index.json` on
  a file system that allocates late, and the conversation would drop out of the listing. A crash
  leaves the old index or a whole new one. `run` reads the file back and fails when it is not what
  it wrote (something wrote the file between the write and the read-back); `verify` checks the
  frozen current shape and that no `mode` is left. A document bigger than `MAX_JSON_DOCUMENT_BYTES`
  (1 MiB) is `unreadable`, so a huge `index.json` is neither read whole nor rewritten.
- **The step is optional (`FormatStep.optional`).** The old index stays fully readable (the listing's
  peek and the keeper read `mode`), so the rename is a convenience: when the write fails (a read-only
  folder, a full disk, no permission to make the temporary file) or the check fails, the
  conversation is NOT refused. It stays at version 3, opens as it is, the failure is remembered
  like any failed step (the same evidence, so fifty accesses attempt the rewrite once, and it is
  tried again when the files the steps read change or after `FAILED_UPGRADE_MEMORY_MS`), and one
  content-free `conversation.format_step_skipped` event (step name and version, in the server log)
  tells it once for the conversation. A step is optional only when the earlier form stays readable
  by the live readers. The other steps are not, each for its own reason: `stream-to-channels`
  makes the channels and `tree-for-channels` the tree, which the live readers need (a conversation
  stored as a stream alone, or with no tree, is not one they open); and
  `item-model-for-agent-channels` rewrites agent channels in place under a marker, so a failed run
  can leave a replacement cut short (the marker, the originals aside), a state only the step's own
  resume reads whole, and opening the conversation over it would be reading a half-moved set. A step
  that is not optional behaves as it always did (`index-effort-optional.test.ts` pins both).
- **`applies`, `satisfied`, damaged input.** `applies`: the index parses in the old shape and has no
  `effort`. `satisfied`: it parses in today's shape (the normal case: every conversation saved since
  the rename, which only has its `format.json` moved 3 to 4; an index with both keys too, where the new
  key has always won, and which is left as it is). A missing, damaged or other-shaped index (garbage,
  a list, an invalid `mode`) is neither: nothing is written, no version 4 is stamped, nothing is
  refused. The step does not judge a damaged file: `get` and `list` report it as they always did.
  Such a conversation is left at 3 (or unstamped), open, and is re-evaluated at EVERY call: a listing of
  its folder, a read of `format.json` and a parse of the one small index; cheap, and it is stamped 4
  the access after the index is repaired. An index with both keys whose values differ keeps the stale
  `mode` for good: the live reader's `effort` wins, and `verify` only runs after a step run, so the
  last layer, which replaces the peek, must decide what becomes of such a `mode`.
- **The detector.** A conversation with no `format.json` and a tree reads 2 (the item model step
  looks at it, then the index step); one with an index and none of the earlier forms (a new empty
  one, the oldest history alone, the half form) reads 3, so the index step is asked; a folder with no
  index at all reads 4 and no step is asked. Nothing is written for a folder with no index.
- **`list` and `get` keep the tolerant reader.** Upgrading thousands of conversations at a listing is
  not viable, so the decorated store passes `list` and `get` through and they read the index with
  `legacy-effort`, which therefore stays until the last layer: it is the one deliberate exception to
  "no reader sees an old form" (the listing's peek). A listing of old-index conversations returns the
  same records as before, writes nothing and makes no `format.json`
  (`index-effort-listing.test.ts`). The last layer replaces the peek: the step folder exports one
  reader of the old shape (live code does not copy a step's shape), `list` and `get` read the index
  with it, and `legacy-effort`'s index reader goes; its stream readers already moved into the steps that read the stream, and its profile reader is not a conversation form.
  The listing keeps reading one file per conversation.
- **A conversation refused at an earlier step.** A step that does not apply and is not satisfied stops
  the chain for that conversation, and when that step is not optional the conversation is REFUSED
  (`not_current`, see "The refusal"), so one stuck at version 0 or 1 (a stream with no entry, or only a
  torn line) never reaches this step even though this step reads one small file and depends on no
  earlier one; a conversation with no readable index never reaches it anyway. It is not opened, so no
  reader meets its old index through a reopen; the listing's peek still reads it, since a refused
  conversation is listed. The last layer must not delete the peek before it has decided what such a
  conversation lists as: it either lets a step declare that it does not depend on the earlier ones, or
  keeps refusing it with the closed reason.
- **Cost.** For a conversation whose index is already in today's shape (every one saved since the
  rename), one read of `index.json` and `format.json` written; for one with the old shape, one
  read, one small replace and the version file.

## The history notice shapes step of the format chain

The fifth step, `HistoryNoticeShapesStep` (`format-steps/history-notice-shapes/`, version 4 to 5),
makes the last read-time mapping outside the chain a step: an older history holds `notice` records
whose task snapshots have no `kind` (the first versions had only commands, so a snapshot never named
one), in a `task-finished` notice (`task`) or in the `notices` of a `tasks-finished` one (each a
notice, which may carry its own `task`). The history reader maps them while reading
(`old-notice-shape.utils.ts`); the step writes the files again once,
at the conversation's first access, to `history.jsonl` and every `agents/<session>.history.jsonl`.

- **The decision: a rewrite in place of the files that need it, and only those.** The alternative, a
  no-op marker that keeps the mapping for ever, leaves the last workaround in the readers for good.
  The cost of the rewrite is what keeps it safe: a history is the one large file of a conversation
  (tens of MB, a few GB at most), so the step reads each file once, line by line with one line held,
  and parses only the lines that name a notice (the key `notice`: a line without it is passed over
  unparsed); a file with no old line is never written, copied or touched (same inode, same time), which
  is nearly every one. The first access of a conversation pays one streaming scan of its histories,
  once: at version 5 no step runs again.
- **What is written.** Only the lines in the old shape: re-serialised from their own JSON with the
  snapshot given `kind: 'task'` as its last key. Every other line is copied as the bytes it has (not
  decoded and encoded again), so no key moves, no number is formatted again and a byte that is not
  UTF-8 stays; `seq` is in the line and is never touched, so the line count, the order and every `seq`
  are what they were. The mapping is a frozen copy in the step folder
  (`history-notice-shapes-line.utils.ts`) and the step imports no live schema and not the reader's
  mapping; its tests compare it with the live mapping over every shape the reader handles (the old
  path is the reference) and with a hand-written line for each. The written shape is frozen too:
  `verify` checks it (no snapshot without a kind, `seq` as it was, every other line as it was) and
  does not follow a change of the live schema; the tests read the result with the live strict reader.
- **The file.** Written whole beside itself (`<name>.replace`, any earlier one is removed first), made
  durable, and renamed over the old file, then the folder is synced (the port's `rewriteTextLines`,
  which has the durability of `replaceJsonLines` and no 16 GiB buffer: it streams). Before the
  rename the file is looked at again, and one that changed since the rewrite began (an append) is not
  replaced. The original is kept as `<name>.before-5`, made before the rename: **a hard link of the
  same bytes when the file system links** (nothing is copied; the disk use doubles only for a file
  that was rewritten, until the backup is removed), **else a copy** (written beside it as
  `<name>.before-5.copy`, synced and renamed; FAT and exFAT, some network and bind mounts, another
  device refuse the link with `EPERM`, `EXDEV`, `ENOTSUP`, `EOPNOTSUPP`, `ENOSYS` or `EMLINK`), which
  costs the file's size again for the rewritten files only. A link that fails for another reason, or
  a copy that fails too, fails the step as any failure. **The backup is kept until the user removes
  it**: nothing runs again for a conversation at version 5, so no later open could remove it. A backup
  that is already there is kept and **can be older than the file the run read** (a rerun after
  appends, a copy the user kept): `verify` compares only a backup the run made, and otherwise checks
  the line count the run read. A cleanup (`sheavly` removing `*.before-5`) is a later task. A history
  name that ends `.before-5` is never read as a history. A last line with no newline (a write cut off
  by a crash, which the writer trims at its next open) is not a record: it is copied as the bytes it
  has, without a newline. A history that is a symbolic link is never rewritten (a rename would
  replace the link and leave its target as it was).
- **Not optional, and why.** A failed rewrite refuses the conversation (`upgrade_failed`): it stays
  at version 4, nothing is opened, and it is asked again when the files change or after the memory
  expires (the evidence lists `agents/*.history.jsonl` too, up to `MAX_EVIDENCE_AGENT_HISTORIES`).
  The old shape would still be readable, so `optional` would be allowed by that rule alone; it is not
  used, and the rule below (not asking again in the same process) is what would make it safe, so it
  stays a choice: a persistent failure (a read-only disk, a quota) then refuses the conversation
  though the old reader could still read it, an accepted availability cost, instead of leaving it
  open at version 4 for good. The 53 real conversations with an old shape are the ones that cost.
  Histories are written one after the other, each by its own temporary file; a failure on a later one
  leaves the earlier ones whole and rewritten, and the next run finishes the rest.
- **Never a live file: `rewritesWritableFiles`.** A conversation an OPTIONAL step skipped (the index
  step, which had nothing to do or failed) is opened as it is stored, so a writer may append to its
  history from then on. The runner keeps, per process, the conversations it opened that way and
  does not ask a step that carries `FormatStep.rewritesWritableFiles` about them again until the
  process restarts: a rename of a new file over a log a writer holds would lose what is appended
  meanwhile (into the old inode, which the backup names). A conversation that is refused has no
  writer, so it needs no such rule; the failed-upgrade memory is what stops its histories from being
  read again at every access. A fresh process over the same folder asks the step again and may rewrite. Only this
  step carries the flag: the index step replaces a small document written whole, and the keeper
  writes it from its own current-form entry only through the decorated store, so once it has
  written, the step no longer applies (the one window left is a read followed by a rename of one
  small document, with a metadata update at risk, no log line). The channel steps are not flagged
  either: the item model step does replace agent channels, and whether a writer can hold one then
  is not settled by this task (a follow-up may flag it). A conversation opened this way in this process therefore stays at version 3 until the
  next process even when what stopped the optional step is repaired.
- **`applies`, `satisfied`, damaged input.** `applies`: some history has a line in the old shape and
  none is damaged. `satisfied`: no history has one (a conversation with no history at all too: nothing to
  scan, so it is stamped 5). A history is damaged when a line that names a notice is not a JSON
  record, or a line is past the line limit, or the main history is a symbolic link: the step does not
  rewrite or stamp such a conversation, and as it is neither due nor satisfied the conversation is
  REFUSED (`not_current`, "The refusal") at version 4, nothing opened, until the history is repaired.
  A last line with no newline is not damage: it is not looked at. A damaged line that does not name a notice is not looked at (it is copied as it is when another
  line makes the file be rewritten, and stays as damaged as it was). The refusal is remembered while
  the files are unchanged, so the histories are not scanned again at every call. A resumed run needs no case of its own: a crash after the backup and
  before the rename leaves the original (still old: `applies`), one after the rename leaves the new file
  (current: `satisfied`, the version moves).
- **The detector.** One more rule: a conversation with no `format.json`, no index and a `history.jsonl`
  or an `agents` folder reads 4, so this step is asked; one with an index reads 3 as before and goes
  through the index step first; a folder with neither reads 5 and nothing is written.
- **The reach of the step.** The step is last and no step follows it, but it is reached only through
  the earlier ones. A conversation an earlier step that is not optional stops (version 0, 1 or 2
  until repaired) is refused, so it is never opened with old notices. One an OPTIONAL step stops (a
  missing, damaged or other-shaped index, or a failed index rewrite) is the exception: the chain
  ends at the skip, at version 3, the history step is never asked, so a damaged or symlinked
  history on it is NOT refused and its old notice shapes still need the live mapper.
- **What the layer after the steps must do (the work that removes the workarounds).** Delete
  `old-notice-shape.utils.ts` and the `z.preprocess` in `stored-history.validator.ts` (so
  `history()` validates with the strict schema; the stream readers keep their own copy of the
  mapping in the first step's folder); only after deciding what becomes of a conversation left at
  version 3 by the optional index step, whose history the chain never judges and may hold old notices
  or be damaged or a link: the layer that makes the history reader current-form only MUST either make
  the index step non-optional, or ask the history step despite an index skip, or keep refusing such a
  conversation; and decide when to remove the `.before-5` backups.
- **Cost.** A conversation with no history in the old shape (nearly every one): one streaming read of
  each history, parsing only the lines that name a notice, then `format.json`. One with an old shape:
  that read, a second one and the write of each file with an old line, a read of both for `verify`, and
  the version file. Memory is a block of the file and one line, whatever the size.

A conversation kept before the channel layout has `stream.jsonl` (one global `seq`), `history.jsonl`,
`agents/<session>.history.jsonl` and `outputs/<ref>.log`, and no `channels/`: no tree channel, no
node channels, no usage channel. `PreChannelBuilder.build({ conversation, stream, history,
mintItemId? })` (`migration/pre-channel/`) turns what it stored into the channels the layout has, in
the form `ConversationStore.createChannels` takes. It is pure: it reads through the two factories it
is given and writes nothing, so the originals are never touched. The caller (the chain's first
step) creates the set.

The same build is the first step of the storage format chain, `StreamToChannelsStep`
(`format-steps/stream-to-channels/`, version 0 to 1): a conversation with a stream and no channel is
given its channels at its first access, and its `format.json` is then `{ "version": 3 }` (the step
makes the tree and the agent channels in the item form with the channels, so the two steps after
it have nothing to do: see below), written after the channels. The step wraps the live builder (freeze on demand), but holds the readers of the form it reads, frozen
in its own folder (the `stream-form-*` files): the old stream's schema, the mappings of the shapes
older releases wrote (`mode` for `effort`, a queue line with no message id, a task snapshot or a
summary failure with no `kind`), the tolerant reader the build uses (it skips events nothing needs)
and the strict one the second step uses, both over the port's `readTextLines` (one line held at a
time, a last line with no newline skipped, a line past the port's limit refused), the reader of the
user messages of the history (`history.jsonl`, or the oldest `history.json`) and `readStoredLog`. The
second step reads the stream with the same files, so that folder is the one place the old stream is
read; no store port serves it, and what stops an outside import is the lint rule's `stream-form*` pattern (the runtime's exports map reaches the `.utils`, `.constants` and `.types` files, not the `.helper` and `.validator` ones). **Known gap: the form is not yet fully frozen.**
`stream-form-entry.validator.ts`, `stream-form-history.helper.ts` and `stream-form-lines.helper.ts`
still compose live protocol validators, listed exactly by the step's pin test (`schemas`):
`event.validator` (`entryEventSchema`, the loop event union), `session.validator`
(`sessionInfoSchema`, `sessionIdSchema`, `inboxMessageSchema`), `task.validator` (`taskInfoSchema`),
`queue.validator` (`queueChangedSchema`, `promptStartedSchema`, `promptRefusedSchema`),
`approval.validator`, `message.validator`, `model.validator`, `time.validator`,
`history.validator` (`historyRecordSchema`, for the user messages of the oldest history) and
core's `validation.validator`. A change to one of those live schemas can therefore change what an
old stream reads as, and the step's hash pin does not see it (the golden outputs on
`v0/stream-only` and `v0/old-shapes` do, for the shapes they hold). They are composed, not copied,
because copying the whole event union and its dependents is a large change beyond the move; a later
layer (or a follow-up) copies them into the folder, after which the pin test's `schemas` list is
empty.

**Also not pinned.** The second step (`tree-for-channels`) reads the stream through
`../stream-to-channels/stream-form-lines.helper.js`, listed as `live` in its pin: a change to that
reader moves the stream to channels pin only, and the tree step is guarded by the `v1/*` goldens.
`readStoredLog` uses the sessions classes `LastTokens`, `MessageContexts` and the `StoredLog` type
(`sessions.types`), which are live and unpinned too.

**Differences from the old readers** (accepted; the user's home had no conversation left in these
forms: all conversations were converted at format 5 on the real machine, so no real file shows
them, and a hostile local file is needed to meet them). The port has no call for the kind of a
file, and layers 4 and 5 change nothing here, since the oldest history form is read only by the
first step.

- A single-line `history.json` between 32 MiB and 256 MiB was read whole before (the old reader
  checked the size, then read the file); the port's 32 MiB line cap refuses it now, as damaged, and
  that refuses the conversation's upgrade. The memory shape of this reader is the lines read, their
  join and the parsed tree: three to four copies of the file.
- The old reader refused any `history.jsonl` or `history.json` that was not a regular file (a
  folder, a pipe, a device, a link). Now only a symbolic link is refused (`isLink`); `exists` is true
  for a regular file only, so a FOLDER named `history.jsonl` falls through to `history.json`, or to
  no history, and a pipe named `history.json` would block on open (as one named `stream.jsonl`
  already does). A test pins the folder and the link cases.
- The readers are slower per line than the old ones (extra generator layers per line): one measured
  run on a loaded machine converted a 237 MiB stream in 126 s against 74 s with the old code; not
  re-measured. Reading the stream once instead of about 12 times (#763) follows and removes the
  dominant cost.

The two pins guard different
things: the hash covers the files of the step folder (the readers included, not the builder it wraps),
so a change to a reader moves it, and a change to the builder does not; the golden output of the step
on the `v0/stream-only` fixture, and on `v0/old-shapes` (entry shapes older than the schema), is the
guard for the builder, and fails when what the builder writes changes. The change that next touches the
builder copies it into the step folder first and updates the pins. The host's reopen and `migrateStored` find
the channels already there. A conversation with no readable index entry (a partial restore, or an index
damaged for now) or a stream with no entry is not converted and not stamped: the step's `applies` says
so, the conversation stays at version 0 and is REFUSED (`not_current`, see "The refusal"), and it is
asked again (from memory while its files are unchanged) until the index is back.

The tree for a conversation that has agent channels and no tree (`ExistingChannelsTree`, written with
`addChannel`) is the second step, `TreeForChannelsStep` (`format-steps/tree-for-channels/`, version 1
to 2), wrapped the same way: the hash pins the step folder, the golden output of the step on the
`v1/channels-no-tree` fixture pins what the tree builder writes. What the versions mean:

| Version | The conversation                                                                                                                   | How it is told                                                                                                                                                                       |
| ------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 0       | stored as a stream: a `stream.jsonl` and no channel                                                                                | the detector (names only), or a `format.json` of 0 never written                                                                                                                     |
| 1       | has channels, a `stream.jsonl` and no `tree` channel                                                                               | the detector, or `format.json` `{ "version": 1 }`                                                                                                                                    |
| 2       | has a `tree` channel, or has no stream to make one from                                                                            | the detector (a tree), or `format.json` `{ "version": 2 }`                                                                                                                           |
| 3       | every agent channel is in the item form, but for the ones the record of unreadable channels names and the ones held back with them | `format.json` `{ "version": 3 }`, written by the item model step, or the detector for an unversioned conversation that has an index and none of the forms above (no tree, no stream) |
| 4       | its index, when there is a readable one, is in today's shape (`effort`, not `mode`)                                                | `format.json` `{ "version": 4 }`, written by the index effort step, or the detector for an unversioned folder with no index and a history (`history.jsonl` or `agents/`)             |
| 5       | no history (`history.jsonl`, `agents/<session>.history.jsonl`) holds a notice in an older shape, but for one that is damaged       | `format.json` `{ "version": 5 }`, written by the history notice shapes step, or by the detector for a folder with no index and no history, which is never stamped                    |

Every conversation with a readable index and no damaged history ends at `{ "version": 5 }`; these do
not: a folder with no index and no history (it reads 5 and no step runs, so nothing is written: it has
no `format.json`, or keeps the one it had), a conversation with a damaged or other-shaped index (it
stays at 3 or unstamped, and OPENS: the index step is optional), and one whose optional index step
failed (at 3, told once); the history step is never asked for those, so a damaged or symlinked
history on one is not refused. The conversations whose earlier steps stop them (version 0, 1 or 2
until repaired) and one with a damaged history that the chain reaches (stuck at 4) do not end
anywhere: they are REFUSED (see "The refusal"). The index step writes only the index and the version file; "nothing else
changes" holds for it, not for the earlier steps, whose own stamps (1, 2, 3) and files are written
when they run.

The detector reads folder listings only; whether the stream has an entry is the step's `applies`
(one line of the stream, only for a conversation that has channels and no tree). A conversation
with channels, no tree and no `stream.jsonl` is the half form: no step can repair it (there is
nothing to build a tree from), so it reads as version 3 (no rule before the index rule matches: only a
tree is version 2), so only the index effort and history notice shapes steps are asked, which stamp 4
when its index is readable and 5 when no history is damaged, and leave everything else as it was
(a history with an old notice is rewritten); it opens, and the host restores it with an empty log
and a `restore_gaps` warning (`noUsableTree`: no sessions, its history intact, its stream never
read). A conversation with a stream file that has no
entry reads as version 1 and is REFUSED (`not_current`, naming the tree step: its input is
missing). `applies` is true only for the
exact state (channels, no tree, a stream with an entry). When it is false the step says why through
`satisfied`: a tree that is already there (the stream step writes one, and so did the host's earlier migration) means
the work is done and the runner moves the version to 2 without running or checking the step; a
missing index or an empty stream means the input is missing and nothing is stamped. A conversation
whose tree cannot be made (two channels that fit one life of a session: `ambiguous_channels`, or a
stream with a gap) is refused as `upgrade_failed` (`storage_failed`, naming the conversation and the
versions) until it is repaired, and the refusal is answered from memory while the folder is unchanged.

## The refusal

A conversation that is below `FORMAT_VERSION` after the chain stops is refused with a
`ConversationFormatError` (reason `not_current`), never opened in an old form. The exact rule:

- A step that is NOT `optional` whose `applies` is false and whose `satisfied` is false or absent
  (it has no input, or a read of it was refused) refuses the conversation: "Conversation <id> is
  stuck at format <n>: step <name> cannot run for it (it has no input, or a read was refused), so it
  was not opened; earlier steps may already have run; run `sheavly conversations migrate`, or fix the
  conversation and try again". The line names the step and the version; it never holds a path or
  stored text. "Earlier steps may already have run" is literal: the steps before the one that
  refuses have stamped `format.json` (at 1, 2, 3 or 4), created the channels or made the tree, and
  that is kept; the refusal only means nothing was opened.
- A step that is not optional and whose check (`applies`, `satisfied`, `run` or `verify`) throws or
  fails refuses it as before (`upgrade_failed`, `step_check_failed`), and a conversation newer than
  the code is `newer_version`.
- A step that is `optional` (the index step) that has no input, or fails, is no reason to refuse:
  the conversation opens at that step's `from` version (3), the history step after it is not asked
  in this process, and the next process asks again.

So the stuck forms are refused: a stream that is empty, cut off, or whose first line is no entry
(`{}`, which the step's check cannot read: `upgrade_failed`), with channels beside it too; a stream
with no index entry to build the channels from; a version-1 conversation with channels, no tree and
no stream entry; a `channels` entry that cannot be listed; a history with a damaged line or one past
the line limit; and a SYMLINKED history (the history step leaves a link alone, and it used to open
with the writer appending through the link: now it is refused). A damaged index, an index in no
known shape, or none, is not refused (optional); the listing leaves out an index that does not
parse at all, so such a conversation is not found by id either. A stream file that is EMPTY (0
bytes), or holds one torn line, beside an index and no channels, and a stream-only conversation with
no readable index entry, are now refused (`not_current`, `507`) where the earlier host path said
`nothing_to_migrate`; the census found none on the maintainer's machine.

A transient read refusal (`EACCES`, `EIO`) on the head of an agent channel makes the item model
step's `satisfied` false (`headFailed`: the first entry could not be read, which says nothing about
the channel), so the conversation is refused as "cannot run for it" for as long as the failed-upgrade
memory keeps the answer, up to 60 seconds. Permissions are not part of the memory's evidence key
(the files' names, sizes and modification times are), so a `chmod` that fixes the read is seen only
after the memory expires: accepted.

A host reopen whose tree read fails for an I/O reason (a `StoreError` that is not `invalid` or
`damaged`) now FAILS the reopen (`storage_failed`, retryable, nothing opened) instead of opening
with an empty log. A tree that is missing, empty, has no root or is damaged still opens with an empty
log and a `restore_gaps` warning (`noUsableTree`).

The runner's refusal is remembered by the failed-upgrade memory with what the files the steps read
looked like (so a polled conversation is not read again at every call, and is asked again at once
when a file changes or after a minute); the decorated store tells it to `onFormat` once for each
reason until the conversation becomes current or is deleted. `list`, `get` and `delete` never
upgrade and keep working on a refused conversation; the backend answers `507 storage_failed` with
the line, and `sheavly conversations migrate` prints it.

There is no let-through for a refused conversation: it is refused at once, so no writer exists. The
runner's let-through set (`rewritesWritableFiles`) now only holds conversations an OPTIONAL step
skipped, which open as they are and are not asked about a step that rewrites a history until the
process restarts. The read-only census (`apps/backend/src/format-census.ts`) counts as `stuck`
exactly what the chain would refuse (`stuck` and `check_failed`), and an optional step's stop as
`optionalSkipped`: on a real home it found none stuck.

Three more cases of the tree step, as real conversations showed them:

- **A conversation stuck at version 1.** One the detector reads as 1 that never converts (a stream
  with no entry or only a torn line, a `channels` folder holding only invalid-named `.jsonl` entries)
  is refused at every access (from memory while its files are unchanged): the item model step after
  this one never runs for it. A step that does not apply and is not satisfied and is not optional
  refuses the conversation until its input is repaired, so no later step is asked for it.
- **A listing that cannot be read.** A `channels` folder that denies listing is not damage in the
  data, but the step answers not due (`applies` and `satisfied` both false), so the conversation is
  refused (`not_current`) until it can be listed, and asked again when its files change or after a
  minute. A damaged first stream entry (not JSON, the wrong shape, the wrong `seq`) is data and
  refuses as `upgrade_failed`.
- **A stream line today's schema does not accept.** The tree is built from the strict stream reader,
  so a line that fails today's stream schema (an `event.notice` shape, an unknown event type) refuses
  the rebuild as `upgrade_failed`, even though a real conversation with such a line had a tree on disk
  when it was written. Such a conversation keeps working only while it keeps its tree: the step does
  nothing for one that has it, and one that loses it is refused until the stream is repaired.

```ts
const { channels, report } = await PreChannelBuilder.build({
  conversation, // the index entry: its title and model stand in for a session with no snapshot
  stream: () => migrationStreamEntries({ files, onSkipped }), // LegacyStreamEntry, `seq` order, the step's own reader over the port's readTextLines: it skips events nothing needs
  skippedEntries: () => tally.total, // how many it skipped, once a whole pass was read (optional)
  skippedByType: () => tally.counts(), // the same by label, at most 20 (optional): `SkippedEntryTally`; both are read right after the plan's pass
  history: () => userMessageRecords(files), // HistoryRecord, the user messages of the main session
});

await store.createChannels({ id, channels }); // reads each channel's entries once, in order

const { ok, problems, unjoinedPrompts, lostNodes } = report(); // complete after the last channel
```

`channels` is the tree first, then one channel for each node, a parent before the children it
spawned (the store reads them in that order, and a child's `opened` names a cursor of its parent's
new log). A channel that is not what it must be ends with a `PreChannelError` (`reason` and
`channel`, never a title, a prompt or a path), so the store creates nothing. The last channel to
end checks the whole before it ends, so a failure the report holds cannot be committed.

## What becomes what

| Stream                                                            | Channel                                                                                                                                                                                                    |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| a session (each life of it)                                       | a node `a<n>` of kind `agent`, on the tree (`node_opened`, `node_closed`) and its own channel in the item form                                                                                             |
| a task of kind `task` or `service`                                | a node `c<n>` or `s<n>`: `opened` (`b0`, the command, the description, the `outputLog` reference) and `closed` (the exit code, how the output ended, `b<bytes>`); no output is copied, `outputs/` keeps it |
| an old-form task (read as kind `task`) whose call started a child | none: it is the node of that child (see below)                                                                                                                                                             |
| a task of kind `agent`                                            | none: it is the node of its session                                                                                                                                                                        |
| a session the stream released (`session_released`)                | a `session_released` entry on the tree, named by the session's id, with its parent's and its start time, at the place in the order the stream released it (after the node's close)                         |
| the queue's `queue_changed`, `prompt_*`                           | the same entry on the tree                                                                                                                                                                                 |
| a main agent's runs                                               | a `run_started` entry on its channel where each told run begins, with the prompt's text for a prompt                                                                                                       |
| approvals                                                         | not carried (none can be waiting), counted as `approvalsOmitted`                                                                                                                                           |
| the usage events                                                  | on the agent channels as `event` entries; **no usage channel is built**: a reopen creates it as it does for any conversation of the old layout, marked `earlierUncounted`                                  |

A session that ended and appears again (a conversation that was closed and reopened restores its main
session under the same id) is a node for each life, as a reopen makes one: the tree lists them as
main agents, the earlier ones closed, and the terminal's `earlierMainAgents` counts them. A
sub-agent has no `run_started`: the task it was given is in its parent's `start_agent` call.

## Ids

Each node's id is minted from `NodeIds` in the order its session or task first appears in the
stream (`a1`, `a2`, `c3`, …: one counter for every kind), never a stored session id or task id: the
session id is not the node's id but a field of it. Every agent node the migration writes (on the
tree, and on its own channel's `opened` and `updated` entries) carries the `sessionId` of its
session, so each life of a session names the same one, and that id is the link to the session's
history. A command or a service has none. The
reopen that follows the migration restores the conversation's sessions from these channels and not
from the stream (`SessionRegistry.readRestoredLog`, see sessions.md): the sessions are the agent
nodes grouped by this id, and what was released is what the tree's `session_released` entries name.
Channels built before the id was written have none, and a reopen of such a conversation puts back
the main agent under a new id and its sub-agents as lost; remove its `channels/` folder and run
`sheavly conversations migrate` again to build them with ids (the originals are never changed). The
builder keeps the old-to-new mapping to itself; the node's channel carries it as the live writers do
(`opened`'s `spawnedAt` and `spawnedBy`, a launched task's `nodeId` on its tool item, which the
builder rewrites from the old node id, or adds when the old event had none). A reopen starts its
counter past these (`NodeIds.readStored`).

## Closing what was unfinished

- A node whose end the stream never says is closed `lost`, with no outcome and no exit code, at the
  time of the last entry: a session still running, a sub-agent cut off, a command or service whose
  `task_ended` is missing (its `closed` cursor is the size its output was last known to have).
- A main agent whose last snapshot says it was idle (or that ended) is closed as a live close closes
  it: `closed` with the outcome of its last run (`completed` when it kept none), or the state its
  end named. One still running when the stream stops is `lost`, as `TreeChannelWriter` closes it at
  a reopen. A session's end is held for the `done` of its run, as the writer holds it.
- The tree is never closed: the conversation goes on from it.

## Order stamps

Every entry's `order` comes from the stream's `seq`, so a replay across the channels is the order the
stream had. An entry made from the stream entry at `seq` gets
`((seq * lanes) + lane) * ORDER_SLOT + index`: `lane` is the channel's (the tree is 0, each node 1
and up in the order its id was minted), and `index` counts the entries that channel stamps at that
`seq` from 0, at most `ORDER_SLOT` (4,096). So no two channels stamp one number, a later `seq` is after
an earlier one in any channel, within one `seq` the channels go tree, then parent before child, and
every channel's own stamps rise. The nodes' ends the stream never saw are stamped at one past the
last `seq`. A message is stamped where its text ended, not where the entry that completed it was read.
The numbers stay under `ORDER_CEILING` (half the safe integers): a reopen seeds
`ConversationOrder` from the newest stamp of every channel and goes on past it, so the conversation
has room. A channel that does not fit ends with `order_overflow`.

## Prompts

The stream does not hold a prompt's text. A run's text is the queue's `prompt_started` entry for its
message id when there is one, else the one history user message with that id (the text of its
parts when it ran skills, what the person typed). A run that names the same message as the run
before it is a wake and needs no text.

A stream from before message ids names none, and the stream has no entry that says why a run
started (the entries carry an optional `messageId` and nothing else): a run is joined to a history
message by its time only when all of these hold, else it is left with no `run_started` and counted
(a prompt's entry needs the id and the text), never given a guess:

- the run names no message and does not begin with what a woken agent is told (`task_completed` or
  `message_received`): a run that does is a wake whatever the history holds, so a message that
  started no run (a local slash command, a refused or empty prompt) is not its prompt. A stream that
  cannot tell a prompt from a wake in any other way is joined no further than this;
- the message was written at or after the life of the session opened (its first stream entry) and
  after the run before it ended, and not after the run's first event: the first run of a session, and
  the first run of a later life of it, never take a message from before that life began;
- it is the only message in that window, and it lies in no other run's window, and no run names it
  by id;
- it has an id, which the run takes.

No message is `unmarked_run` for a run with no message at all, `unjoined_prompt` for the others. A
prompt joined this way is counted in `windowJoined` in the report: information a host can log, no
problem and never a reason for `ok` to be false.

The history the builder is given is the step's own reader of the user messages (`userMessageRecords`),
not the store's `history(...)`: the user records of `history.jsonl`, or, for a conversation of the
oldest form (one `history.json` holding a bare array of messages, read whole through the port's line
reader and refused past 256 MiB, or when one line of it is past the port's line limit), its user
messages with their position in the array as `seq`. A `history.jsonl` or `history.json` that is a
link is refused before anything is read.
Every user message of that form has a time, and only some have an id, so a run that names a message
is joined by id and one that names none by the window above. Real conversations of that form showed
what a history cannot give: nearly all of its user messages with no id were the harness's own
messages (what a woken agent is told, which are not prompts), and the prompts of the oldest runs were
missing from it altogether, as that file was rewritten whole when a summary replaced older messages.
Those runs stay without a start entry and are counted `unjoined_prompt`, with no text, and the
migration still commits. This is also why a conversation has fewer prompt runs than user messages:
a user message with no id is not a prompt, and a run that continues from the same message is a wake.

## Launched tasks

The tool call that launched a command, a service or a sub-agent carries the node it made. A command
or a service is found by the task as it started. A sub-agent's task from the first versions names
no session (`agentSessionId` was added later), so it is found the way the session names it: the
agent node the launching agent's call started, by the call's id (the session's `startedByCall`).
Call ids are a provider's and repeat, so the join is made per launching agent, takes the child
whose start is closest to the task's, and takes none when two are equally close. A task it cannot
find is `task_node_unmapped`, and the call loses its link to the child.

The oldest releases also gave a task no kind, which the legacy reader reads as kind `task`, so a
sub-agent's task reads as a command. A real conversation of that form showed how the two relate:
every sub-agent session had a task whose call id equalled the session's `startedByCall` under the
same launching agent, each such (launching agent, call id) pair was unique among the task starts and
among the children, and the session was named before the task started. So the plan makes no command
node for a task whose call started exactly one already named child of the launching agent and that
no other task start shares, and the lookup gives that task the child's node (a command's own node,
when there is one, always comes first). A call shared by two task starts or two children joins
nothing: they all stay commands. Any other task of that form is a command, and a task that came
before its child is still one: the join is never made by a guess.

## The host's reopen

The host no longer runs the builder: the chain's first step does, at the conversation's first
access, before the reopen reads the tree, the write order and the node numbers, which are then the
migrated set's, so the reopen goes on from it (a new main agent past the migrated node ids, the tree
never closed, `ConversationOrder` past the migrated stamps, a usage channel that starts at the
reopen with `earlierUncounted`). The step does so only for a conversation with no channel and a
stream with an entry, and never for replay or the stored listing. It hands `build` the index entry,
the stream and the history it reads through its own readers, then `createChannels`. A failure of either, whatever
it is, refuses the conversation (`upgrade_failed`): it is not opened as before the layout. A
conversation whose channels have no usable tree and no stream to build one from (the half form, or a
tree channel that cannot be gone on from) is restored by the host with an empty log
(`SessionRegistry.readRestoredLog` never reads the stream): no sessions, a `restore_gaps` problem
with `noUsableTree`, its history intact. A tree read that FAILS for an I/O reason (a `StoreError`
that is not `invalid` or `damaged`) is not that case: the reopen fails (`storage_failed`, retryable,
nothing opened) rather than opening with an empty log, so a disk error is never taken for a
conversation with no sessions.

## A conversation with agent channels and no tree

A conversation stored before the tree channel existed has agent channels (named by the node's id,
which was a UUID then, with a node that carries no session id) and no `tree.jsonl`. The migration
above skips a conversation that has channels, so the chain's second step gives this one a tree
instead, from the same stream and the channels it already has, and writes nothing else:
`ExistingChannelsTree` reads the sessions the stream says (`readStoredLog`, in the first step's
folder, over the strict stream reader: each session as it last was, the released ones apart; a gap
in the stream rejects with a `StoreError`), and the first entry
of each agent channel (`opened`, in either form of the channel), then `existingTreeEntries` makes
the entries:

- `opened`, then a `node_closed` for each life of each session and a `session_released` for each
  released session. A node is closed as a live close leaves an idle main agent, as it ended for an
  ended session, and `lost` for one still running, which is how a reopen leaves each.
- A node is named by the channel that holds its work, so the tree agrees with the channels. A
  session and a channel are the same node when the channel's first entry says the node started at
  the session's `startedAt` and was spawned by the session's `startedByCall` (a main agent has
  none); the channels of one session (a main agent put back by each reopen keeps its start) are its
  lives, oldest first, and the last is the one the session reads as. A session no channel names is
  named by its own id, which is a valid node id and has no channel; a channel no session names is
  left off the tree. A wrong tree is permanent, so nothing is guessed: a channel whose start fits
  two different sessions (the same `startedAt` and call, as parallel sub-agents given one repeated
  call id may have), or two channels of one session that opened at the same time, so their order
  is unknown, fail the build with `ambiguous_channels` and nothing is written. A session that has
  several lives is not ambiguous, nor is a call id two sessions repeat at different times.
- An agent channel whose first entry cannot be read as an agent's (no start time, a parent that is
  not a node id) is not on the tree and its session gets a node of its own; it is counted as the
  warning `channels_unmatched` (a count, never what the channel held) and the migration goes on,
  because the tree is valid without it and failing would leave the conversation without one.
- A node's parent is the node its channel named when that is on the tree, else the newest life of
  the session that started it. Nodes are in the order the sessions started, which has a parent
  before its children, as `sessionsOfTree` needs. Every node carries its `sessionId`, which is what
  the stream had and the channels' nodes lack, so a reopen from the channels restores the sessions
  (sessions, released, lost) the stream said; the golden outputs of the steps are the proof that
  stays.

The tree is added by `ConversationStore.addChannel`, which stages the log and links it into
`channels/` (one link that fails when the tree exists, never a rename over another process's
tree): a cut run leaves no tree or the whole one, the channels are never changed, and a retry after
the link finds it (`created: false`). A conversation that has a tree, one with no stream entry and
one that is live are left as they were; a tree file that is empty or damaged counts as a tree and
is never repaired by the migration. A failure (a gap in the stream, a store that refuses,
`ambiguous_channels`) refuses the conversation (`upgrade_failed`), with its closed reason in the
log, and writes nothing; it is asked again when the files change or after a minute. Commands and
services are not on this tree; their channels stay where they are.

## What the builder costs

The stream is read once for the plan and once for each agent, so the first open of
a long conversation takes time in proportion to the stream's size times the sessions: seconds for a
conversation under about 40 MB, and minutes (about 5 to 10 for a stream of 300 to 500 MB with 175
to 200 sessions) for the largest seen.

## Passes and memory

The stream of a real conversation can be tens of megabytes and interleaves every session, so the
builder never holds it. `build` reads the stream once (and the history once, only when a prompt's
text is not in the stream) into a plan whose size follows the number of nodes and runs: each node's
id, kind, parent, first and last `seq`, states, titles, the number of entries its parent's channel
had when it was spawned and each main agent's runs. The text of a prompt the queue started is kept
only when a run names that prompt (the others are dropped as the stream passes), so memory follows
nodes, runs and the texts of the prompts runs use; the stream's own size bounds even that.
Each channel's entries are made lazily when the store reads them, by reading the stream again:
the tree only when the stream holds queue entries, each agent's channel once (it stops at its own
end), a command or service never. The cost is the stream's size times `1 + the agents`, with
nothing held but the entries in flight, the old-to-new cursor map of each channel a child names and
the transform's own state (`MAX_PENDING_STARTS` calls, one message of at most 8,192 code units).

## Spawn points

A child's `spawnedAt` names the cursor its parent's channel had when it appeared. The builder counts
the parent's entries of the earlier form as it plans (the same `SessionForm` and `RunTracker` feed
the plan and the channel, so they agree) and names the old cursor; `transformAgentChannel`'s map
moves it to the new one, the first entry written at or after it, as `rewriteSpawnedAt` does for a
migrated channel. A cursor the map does not have is `spawn_unmapped`, a failure: the child would
be placed wrong. The old cursor is the number of the parent's steps plus its told runs' start
entries (a run that is not told has none and adds nothing); two computations (the plan's and the
channel's) must agree, and the tests pin the new cursor to the exact entry, after a told run and
after an untold one.

## The report

`report()` is complete after every channel was read to its end: `ok` (complete and no failure
problem), `channels` (each channel's expected and yielded count), `lostNodes`, `unjoinedPrompts`,
`windowJoined` (prompts joined by time, informational), `unmapped`, `unreadable`,
`approvalsOmitted`, `dropped` (what the transform left out, by reason),
`skippedByType` (the skipped stream entries by event-type label, `{ label: count }`) and `problems`, a kind and a count each, never a title, a prompt or a path. A failure problem makes
the transcript wrong (`stream_unreadable`, `history_unreadable`, `spawn_unmapped`, `order_overflow`,
`channel_mismatch`, `channel_unreadable`, `incomplete`, and `ambiguous_channels`, which only the
tree of a conversation that has agent channels raises); a warning only leaves optional text out
(`unjoined_prompt`, `unmarked_run`, `session_without_info`, `task_node_unmapped`,
`dropped_entries`, `skipped_entries`, and `channels_unmatched`, which only that tree reports). The verifier checks as the entries pass: each channel opens first, an agent's
or a work node's ends `closed` and the tree's does not, every cursor is the next one and of the
right kind, `order` rises, a command's count is two and the tree's is its nodes' two entries, the
queue's entries and its opening, and each agent's yielded count is what its transform wrote.

A stored stream or history that cannot be read is `stream_unreadable` or `history_unreadable`. The
history reader judges only the user messages and the stream reader (`migrationStreamEntries`) judges
every entry the builders use, and no other: a session update, a task update, a queue or approval
entry, and an event of a known type are read strictly, and one that is invalid, or a line in the
middle that is not JSON, fails the read. An event of a type the current schema no longer knows (a
retired one, an output continuation) and a `harness_notice` of a shape it no longer holds leave no
state to migrate, so they are skipped unjudged and counted: `skippedEntries` is that count and the
warning `skipped_entries` carries it, a count and never what the entries held. A skipped entry is
no entry of the earlier form either: the agent's channel has nothing for it, and it adds no step
or run.

The skip is by type, so it can drop an entry the migration needed, and the count alone cannot
say: `skippedByType` in the report gives the count of each event-type label (a schema identifier,
never conversation text; `(other)` for a type that is not one; at most 20 labels, the rest under
`(other)`), and a label that is not a known retired type (`output_continuation`) or
`harness_notice` is a finding to look at. A run starts at the first event after a `done`, so a
skipped first event of a run moves that run's start `at` to the next event of the run, and a
run that began with a wake delivery (`task_completed`, `message_received`) and no message id
becomes a prompt run that may take a message of its window; a run whose events were all skipped
is gone. The host's problem report keeps the count and never the labels. A stream with nothing
but skipped entries has nothing to migrate: the stream step has no input, so the conversation is
refused (see "The refusal"). The strict reader the stream's writer and replay use
(`entries(id).read()`) still refuses such an entry; only the migration tolerates it.

## Small limits

- The verifier runs when the last channel has been read to its end. That relies on the store reading
  a set's channels in the order given and fully, which `createChannels` does. A caller that stops
  early without an error must check `report().complete`, which stays false then.
- More than 4,096 entries of one channel at one stream `seq` (thousands of nodes never seen to end,
  all closed at the stream's last `seq`) fail with `order_overflow` rather than collide.
- A task event of an earlier life of a session resolves to the session's last life when looked up by
  session. A task update that is not a start and reuses a task id with a different start is merged
  into the earlier work node: both are rare.
