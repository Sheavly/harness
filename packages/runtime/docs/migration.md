# Migrating a stored agent channel to the item form

`transformAgentChannel({ channel, entries, named, mintItemId? })` (`migration/`) turns the entries of
an agent's channel of the earlier form (loop events, no `format` on `opened`) into the entries of
the item form. It is pure: no store, no files. `AgentChannelMigration` (below) runs it over a
conversation's stored channels, and the host runs that when it reopens a conversation. The earlier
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
`migrateChannels(id)` (`ChannelMigrations`). The host runs it when it reopens a conversation, in
the one process that serves it, before the conversation has nodes or writers and before the repair
of lost channels, so what that repair closes as `lost` is closed in the item form (a call that never
settled is already an `interrupted` item). It returns a `ChannelMigrationResult`: `migrated`,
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
