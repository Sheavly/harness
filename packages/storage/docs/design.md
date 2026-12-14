# Design

How this workspace works inside, why it is built this way, and how to extend it.

## The conversation log

A conversation's `log.jsonl` is the one place its failures are written: a private file of
`LogEntry` lines (`@sheavly/logger`), beside `index.json` and `history.jsonl`. It is written only
through `logSink(id)`, and every entry is made with `createLogEntry`, so there is one shape and one
redaction:

- **Failures of a run** (`run.failed`, `hook.failed`, `tool.failed`) are made by `failureEntry`
  from a record of the run feed (`sessionId`, `messageId`, `at`, `event`). Each has the event's
  time as `time`, its `conversationId`, `sessionId` and `messageId`, plus the model, tool-call or
  hook identity and a failed run's captured `details`. There is no `seq`: join `messageId` to a
  user message's `id` in history. Background sessions retain their originating message even when
  the parent starts another prompt.
- **What the backend logs about the conversation** is an error that ended a request or a
  background run, with its stack and cause chain.

The log is not replayed from anything: a line that was not written is not repaired on reopening,
and a store opened on the same folder keeps appending to the same file. It is a diagnostic
projection of the run feed, not a record: a last line torn by a crash is not trimmed, so the next
line is appended right after it and `jq` may error on that one (`jq -R 'fromjson?'` skips what does
not parse), and a failure whose line was lost in a crash is not written again.

The backend's lines are not awaited by its logger, so they go through one `OrderedAppends` per
file (`jsonl-file/`): each waits for the one before it, and the file holds them in the order they
were logged, even from two sinks made for one conversation. A sink's write is the caller's
logger's to isolate: its failure never reaches the request. Deleting a conversation marks it
deleted, waits for the lines already asked for, then removes the folder; a line that arrives
after the mark is dropped, so a failure while a conversation closes cannot bring its folder back.

Failures with no conversation go to `<home>/logs/backend.jsonl` (`serverLogSink`). Neither file is
trimmed or rotated; a person deletes them.

Files use private permissions. Only selected exception fields are serialized, never
request/response objects, authentication headers or tool inputs. Credential forms and
identity-shaped text in error text are redacted, but paths and error messages can still be
private: review logs before sharing.

## History logs

`FileConversationStore.history({ id, session? })` is a session's durable history: an append-only
`history.jsonl` (the main session's) or `agents/<session-id>.history.jsonl` (a sub-agent's), one
record a line, `{ seq, entry }`. `seq` starts at 0, has no gaps and names an entry for good, so a
checkpoint can say what it covers and a lost write shows as a gap. Entries are never removed, so
original messages stay retrievable after a summary, and the store never rewrites one: the one
exception is the format chain's last step, which writes a history again once, at the conversation's
first access and before anything can append to it, when a notice in it has a shape an older version
wrote (see `history-notice-shapes` below). It changes only the nested notice object of those lines;
`seq`, the number of lines and every other line stay as they were.

`HistoryFile` is an `AppendLog` (`conversation-store/append-log.service.ts`; the stream's file was one
too, until nothing wrote a stream):
the next `seq` is counted from the file once, after a line cut off by a crash is trimmed, and
appends go one at a time through a queue. An append at any other `seq` is refused
(`out_of_order`) and a file with a gap is refused when read, rather than hidden. A new
append-only file is an `AppendLog` with its schema, not a copy of this logic.

A read that fails is a `StoreError` with reason `failed`, and `damaged` says whether the read proved
the file itself is wrong: a gap in `seq`, or a line that is not JSON, not a record or past the line
cap. Those throw sites, and only they, mark it (`StorageFileError.damaged`, set by the line reader;
the `seq` gap raises its `StoreError` with `damaged` itself); `asStoreError` reads the mark and never
infers it from a missing cause, since a `StorageFileError` with no cause can be any refusal (a lock
that timed out, a size check). A read the disk refused (an I/O error, permissions, a folder where the
log is) is `failed` with `damaged` false: it may read next time, so a caller that would lose
something for good on a damaged file (the report a sub-agent owes, see the host README) keeps it for
the next try instead. A history file that is missing reads as empty: the notice is `interrupted`
with an empty report, since a missing file is indistinguishable from a sub-agent that never wrote.

A line is read with `storedHistoryRecordSchema` (`conversation-store/stored-history.validator.ts`),
the current record schema behind one mapping for an older version's notice: a `task-finished`
notice, or one inside a `tasks-finished` notice, whose task snapshot names no `kind` is read as
`task`, the way the stream's legacy readers read it (`old-notice-shape.utils.ts` holds the one
mapping both use). It applies to `history.jsonl` and to every `agents/<session-id>.history.jsonl`,
so the model, the restore of a conversation and the report a sub-agent owes (`owedAgentReports`)
all see the notice as the current shape. Nothing is dropped, so no `seq` moves. The reader does not
write: a history the chain has not rewritten (a conversation an optional step left at version 3,
whose history step is never asked) is mapped again at every read, and the mapping stays until the
layer that removes the workarounds; a conversation with a damaged line, a link or a failed rewrite is
refused and never read. A conversation at version 5 has had its histories
rewritten, so the mapping finds nothing to map in them. Everything else is as strict as it was: a snapshot
with a `kind` that is not one, a snapshot or notice missing a field, a malformed user message or an
unknown notice kind still fails the read with a `StoreError` that never shows what the file holds.
What is written is held to the current schema, so only a conversation an older version wrote holds
the old shape. A shape that cannot be mapped honestly is refused, not dropped: the checkpoints name
the entries they cover by `seq`, and a dropped entry would put every later one out of place.

A whole-file `history.json` or `agents/<session-id>.history.json` beside the logs is not read by
`history()`, written or removed: a conversation kept only in that form (the oldest one) is reopened
with no history for the model, as before.

**For the migration to channels only**, `userMessagesForMigration(id)` yields the user messages of
the main history as `HistoryRecord`s, in the order they were written: the user records of
`history.jsonl` when the conversation has one, else the user messages of `history.json`, an array
of messages with no `seq`, each taking its position in the array as `seq`. Only user records are
parsed, in both forms. `history.jsonl` is read line by line (never held whole): a line that is
JSON but not a user record (a notice of an older shape, an assistant message, a tool message, a
summary) is skipped unparsed, so an entry the current schema rejects cannot fail the migration,
and a cut-off last line is skipped. The envelope of every line is checked as the model's reader
checks it, skipped lines included: a line that is not `{ seq, entry }` with a numeric `seq`, or
whose `seq` is not the count of lines before it (a missing line, a repeated `seq`), fails. A user
message that is not valid, a line in the middle that is not JSON (it could have been a user
message), or a `history.json` that is not JSON, is a `StoreError` that never shows what the file holds. `history()` still validates every entry, with the mapping of an older notice above.

**Also for the migration only**, `streamForMigration({ id, onSkipped })` yields the stream's entries
the migration reads, line by line, and it reads them as `legacyStream(id).read()` does (the forms older
releases wrote included): every entry it yields passed the same schema. It differs in one case: a
line that is an `event` entry whose event type the current schema does not know (a retired event,
such as an output continuation), or whose type is `harness_notice` and does not fit the schema (a
notice of an older shape), is skipped unjudged and counted, because such an event leaves no state
the migration needs. `onSkipped` is told the label of each skipped entry as it is met: its event
type when that is a plain identifier (`[a-z0-9_-]`, 1 to 48 characters), else `(other)`, and
nothing else of it, so a hostile stream cannot put text into a report. The skip rule is by type, so
it can also skip an event the migration would have used had it kept its name; the labels are how a
caller tells. The `seq` of every line is checked as the strict reader checks it, a skipped line
included (it used its `seq`): a gap or a repeated `seq` fails with a `StoreError` that names the
line and the two numbers, and a skipped line with no readable `seq` is not compared (its place is
still counted), so a damaged stream cannot lose an entry unseen. Every
other entry is held strictly: a session update, a task update, a queue or approval entry, and an
event of a known type with a wrong field, that is invalid fails the read, as does a line in the
middle that is not JSON; a cut-off last line is skipped. The failure is a `StoreError` that names
the line, never what it holds. `legacyStream(id).read()` is unchanged and still refuses a retired
event: the migration's stream readers keep that strictness. The method
goes with the migration. Every
message of that form has `at`, but only some have an `id`; a record keeps what the message had, so
the migration joins by id where there is one and by the time of the message otherwise, and never
invents an id (`packages/runtime/docs/migration.md`). That form was also rewritten whole when a
summary replaced older messages, so the older prompts of such a conversation may no longer be in
it. Both files are looked at before either is read: a `history.jsonl` or `history.json` that is
not a regular file (a link, a folder, a pipe) is refused (`failed`), never followed, so a foreign
file cannot stand in for the conversation's history, and a link at `history.jsonl` does not fall
through to `history.json` (only a missing `history.jsonl` does). A `history.json` over
`MAX_LEGACY_HISTORY_BYTES` (256 MiB: the oldest form is read whole, as text and as a tree, and the
real files are a few MiB) is refused the same way, before it is read. A refusal fails the
migration of that conversation, which the builder and the host report; the conversation still
opens from its history as before. The memory store and the placed store give the same method; it exists for that migration and
changes nothing `history()` yields.

## Channel logs

`FileConversationStore.channel({ id, channel })` is the durable log of one channel of a
conversation (the wire model's channels, #438): the entries of a node, or of one of the
conversation's own channels, `tree` and `usage`. It is `channels/<channel>.jsonl`, an entry a line,
in the order they were written, each with
the channel's own cursor: the entry's number in a channel that numbers its entries (`s0`, `s1`, …),
or an offset in bytes in a command's or a service's (`b0`, `b40`). An agent's holds its lifecycle,
one entry for each completed item of its session and each loop event the items do not replace (an
entry of up to 64 KiB, or, for an event, a marker for one that would not fit; a channel stored by
an older release holds every loop event instead, the earlier form), so its file grows with the conversation and is bounded by the channel quota like any other. A channel is named for a node id
(lowercase, so two names cannot differ by case on a disk that ignores it) or is one of the
conversation's own (`tree`, `usage`), and no other name becomes a file (`namedPath` with the
channel name schema).

What may be appended, and what is kept, is one function, `channelAppendEntry` (`@sheavly/core`),
which the memory store applies too, so the two cannot disagree. An entry has to be one the store
can read back (`storedChannelEntry`: JSON, at most `MAX_CHANNEL_ENTRY_CHARS` of it, 64 KiB, far
under the longest line a file is read back with, and the shape a stored line is read as), or it is
`invalid` and not written. What is kept is that JSON parsed again, a plain copy, and everything
after is done to that copy: its order below is checked on it and it is what is written, so a
`toJSON` or a getter on the caller's object cannot pass at one cursor and be stored at another, and
a line holds its keys in the schema's order, not the caller's. Then it has to be the next one
(`channelAppendProblem`): the first entry is `opened` at
cursor 0; a sequence goes on by one and a byte offset never goes back, in one kind of cursor;
nothing opens twice, nothing follows `closed`, and an entry of another channel is not this one's;
or it is `out_of_order` and not written. An entry may carry the conversation's write order (`order`, a whole number from 0, stamped by the
writers, never used as a cursor); the stored line schema accepts and omits it, and an `order` that
is not a whole number from 0 is `invalid`. The store keeps no counter: a reopen finds the highest
by reading the newest entry of each channel (`{ tail: 1 }`), and never past `Number.MAX_SAFE_INTEGER`, where
entries tie on `order` and are ordered by `at`, channel and cursor. That the counter never repeats or goes
back holds as long as no release that does not stamp writes to the conversation after it was stamped; if
one does, a later release may repeat a stored `order`, and a replay then orders those entries by `at`,
channel and cursor among equals only. Which kind of cursor a node's channel uses is the
writer's: the store keeps one kind, it does not look at the node. The file is read once in a
process (after a line cut off by a crash is trimmed) for how many lines it holds, the last of them
and where blocks of lines start, which are then kept and kept current by every append, and appends
go one at a time through a queue; a channel's file is not locked, since a conversation belongs to the one process
serving it, as the stream does. That read holds every line it reads to the same rule, so a file
edited by hand into a log with a gap, a repeat or another channel's line is refused when it is next
appended to or read, naming the file, as the stream's and the histories' gaps are. With an index
(below) it reads only the lines after what the index covers. Entries are never rewritten or
removed, and go with the conversation. A write that arrives after `delete` recreates the folder,
as the other files' do (#241). A write that failed may have reached the file: the channel reads it
again before the next, so a sequence cursor is refused a second time, and a byte cursor, which may
repeat, can be stored twice if the writer sends it again.

`FileConversationStore.channels(id)` lists the channels a conversation has stored: the regular
files `channels/<channel>.jsonl` whose name is a node id or one of the conversation's own (`tree`, `usage`). A marker, an index, a link, a
folder, a stray file or a name that is not a channel's is not listed, and a conversation with no folder has
none. A reopened conversation reads it to find the channels whose node never closed.

A read starts at `start`, at the last `n` entries (`{ tail }`) or after a cursor the reader kept
(`{ after }`). A cursor the channel does not hold or that is not a cursor, or a tail that is not a
whole number from 0 to `MAX_TAIL` (1,000), is `cursor_out_of_range`. `start` streams the file
and never holds it whole. A tail and an `after` read the entries they give and no more than a
block of lines besides, however long the channel is (see "What a channel holds"). Several entries of a byte channel can
share an offset, and an `after` that offset starts after the first of them. A byte channel's bytes
are not here: the output store serves them, by offset, and its log holds only the entries it was
given (the `opened` and `closed` around them).
A line that is not an entry of a channel, or is damaged, fails the read naming the file and the
line, never showing what was on it. The stored line is the protocol's own entry, derived once as
`storedChannelEntrySchema` (`channel-entry.validator.ts`); the storage package's lint
(`storedFileReads`, from `@sheavly/eslint-config`, with its tests) refuses source that imports the
protocol's whole-log schemas (`channelLogSchema`, `channelBoundarySchema`) anywhere else, so a log is
read a line at a time through one definition and never as the array those schemas check. Reading
what an entry's type holds is for the code that knows the type, after the store has handed it over.

**What a channel holds, and where to read from.** `head()` says how many entries a channel holds and
the newest (its channel, cursor and type), without reading it: a channel nothing was written to has
none of either, and asking does not make it. The file store counts a channel's file once in a
process and keeps the count, the newest entry and where every 1,024th line starts
(`CHANNEL_INDEX_EVERY`), and every append keeps them in step. A numbered channel's cursor is its
line's number, so a tail or an `after` says which line to begin after, and a read begins at the
block of lines that holds it, checking that each line up to the first one it gives has the cursor it
should (a place the index got wrong shows there, and is dealt with as below). A byte channel's
cursor is not a line's, and it is found by reading, which is cheap for a command's or a service's:
its log holds a few lines. A kind an extension adds with byte cursors that holds many is read from
its start for a tail or a cursor, and refused past what a request may read. A read gives what the
channel held when it began; an entry appended while it runs is for the next. Asking for what a
channel holds, or reading it, is the first thing a process does with its file, so it loads it: it
trims a line a crash cut off, and may write the index. The host's subscription takes `head()` first and reads only the entries it sends
(`readSelection`), so a client that reconnects with the cursor it last saw, or asks for a tail, does
not make the server read the channel.

**The index.** Reading the file to know all that costs a read and a check of every line, about 15
seconds a GiB, and a conversation that runs for weeks has gigabytes. A channel of at least one block
of lines, and numbered, therefore keeps `<channel>.idx` beside its log (`channelIndexSchema`; a byte
channel keeps none): how many lines the
log held, how many bytes those are, where the last of them starts and what it was, and where every
`CHANNEL_INDEX_EVERY`th line starts; a channel of a million entries has an index of about 15 KiB. It
is written whole or not at all, at the end of each block of lines, when the channel closes (so a
finished channel is covered whole) and after a load that had to read a block's worth of lines. A
process that reads the channel takes the index if the log still agrees with it: it is for blocks of
the same size, it is of a numbered channel, it covers no more than the log holds, it is consistent
(the last cursor is one less than its count), it is a regular file and the log has, where the index
says it ends, the entry and the bytes it says (so another channel's index is not taken: its last
line is not this log's). It then reads only the lines after it, which are at most a block. Anything
else (no index, a link to what is not a file, one too big to read into memory at 8 MiB, one that is
not valid, for another size, whose last line is not the log's) is the same as none: the log is read
whole and the index is made again. The offsets inside are not checked at the load, and a read that
begins at one checks the lines it passes. If a line is not the one it should be, or the place is in
the middle of a line, the log is read whole to find out why, with what the channel knows kept as it
is: if it is well formed the places were wrong, the ones that read made replace them, the index is
written again and the read starts over once; if it is not, the log is damaged, the places were not
at fault, nothing is replaced or thrown away, the read fails with that line named, and the log is not
read whole again for the next read that meets the damage (a process that starts again asks once more;
a read of the disk that failed is not damage, and is tried again). Reads that fail together on the
same places share one reading of the whole log. An index that hides lines or points into the middle of
one is found by the first read that begins there. A line's place is counted in the bytes the file has
(`readJsonLinesAt` reads bytes, and a line of text that is not UTF-8 is one replacement character to
the parser and still the bytes it is), so a damaged byte cannot put every later place wrong, which
would have made each read of the channel read the whole log and fail. It is a cache and never the record, so a write of it that fails costs the next process a read
of the log and never an append. What the index gives up is the check of every covered line at the load: a
log edited by hand inside what an index covers is found by the read that reaches the line (each
line a read returns is checked against its schema), not by the load, and the lines after the index
are checked as ever. The conversation's own channels are the one thing a reopen still reads whole
(`readStored` rebuilds the tree, and the usage, from them), so they are what a very long reopen
would spend its time on: the usage channel is an entry for each model call, a few hundred bytes
each.

**Limits.** A channel keeps at most 4 GiB, a conversation's channels at most 32 GiB together, and
a conversation at most 5,000 channels (`DEFAULT_CHANNEL_LIMITS`; an app may pass others to the
store). A conversation used for weeks keeps its story in one channel and a turn that reads files and
runs commands is tens of KiB of it, so these last months, not days; what to drop from the oldest end
is retention (#45), not a limit. An entry counts as its line, its JSON and the line break. They are counted from the files
once, so a conversation that is reopened carries on from what it holds, and kept by every append; an
entry is held for before it is written, with nothing awaited between the check and the hold, so
channels written at once cannot together pass a limit that each passes alone. An entry past a limit
is `quota` and is not written, after the files are counted again, since a write that failed in
another channel may still be held. That count is of what is on disk, so for that moment a line that
another channel has reserved and not yet written is not counted, and the limit can be passed by
the lines still being written, at most one per channel; it is only at a refusal that is about to
last. A channel that already holds entries then refuses every later
one, for good: it leaves a marker beside its log, `<channel>.full`, which a later process reads, so
a writer cannot leave a log that is missing an entry and go on (a byte channel's offset may jump,
so nothing else would stop it). The marker is read first when a channel is loaded. Until the marker
is written, every append tries again and fails if it cannot, so nothing is stored while the
process lives; if the disk never lets it be written and the process ends, the next finds no
marker, and the writer has been told `failed`. A channel with no entries has none missing: it
refuses that entry and leaves no marker, so refused names cannot pile up files. A reader is not
told that a channel is full: it reads what the channel holds. To take a channel up again, raise
its limits, delete its `<channel>.full` and restart: a running process keeps its refusal. A failed
write may have reached the file, so the channel reads it again, and the quota is set to what the
file really has, so a disk that keeps failing does not fill a channel's room with entries that were
never written. Only regular files are counted: a link is not a log the store made.

**Replacing channel logs.** `migrateChannels(id)` (`ChannelMigration`) replaces some of a
conversation's channel logs with new ones, for a change of format: every new log is written before
one is put in place, then the logs are replaced one channel at a time. It is not all or none: a
failure after the first move leaves a mixed state, which the next open finishes from the originals
(a conversation holds some channels old and some new meanwhile, and both are read). Each new log is
streamed through `checkedChannelEntries` (the rule an append is held to, so a log it writes is one
the store would have accepted) into `channels/<channel>.replace`, a name the channel quota does not
count and `channels()` does not list, with the modes of the log it replaces, and synced
(`writeNewJsonLog`). Then `channels.migrating.json`, which names the channels, is made with `wx`
and the folders are synced. Then, one channel at a time inside that channel's queue, its original
is renamed into `channels.before-items/<channel>.jsonl` and its new log renamed into place (the
original is moved first: renaming over it would destroy it). Then each channel's `.idx` and `.full`
are removed (the old log's index is wrong for the new one), the folders are synced, the marker is
removed last, and the channel quota is counted again. A new log past `channelBytes` is refused with
`quota`, one that breaks the append rule with `invalid` or `out_of_order`, and a channel with no log
or one whose original is already kept with `failed`: all before anything but a temporary file is
made. The originals folder is beside `channels/`, so no limit counts it and `channels()` does not
list it, and `delete` removes it with the conversation folder. The originals are lost only if that
folder or the marker is deleted by hand. The migration puts no stored content in a log, an
announcement or an error message: its errors carry channel names (node ids) and paths. An open
waits for the migration; there is no timeout. What a migration could not do is remembered (below),
so a channel that cannot be read or migrated is read again only when it changed. The only folder
this removes itself is the empty originals folder of an attempt that failed before moving anything,
with `rmdir`.

**What could not be migrated.** `statChannels()`, `unreadable()` and `noteUnreadable(record)` keep
a hint beside the replacement, in `channels.unreadable.json` of the conversation's folder: the
agent channels that could not be read, each with its `size` and `mtimeMs`, the writer's `revision`
(a non-negative integer the store keeps as given and gives back: a reader whose own revision
differs does not trust the record), and, when the whole
migration failed in a way no retry cures (an invalid log, a bug; a quota or an I/O failure is not
handed to it, since the next open should try again), a `failure` (a store's reason or an error's
name, never a message, and the stats of every node channel). A record that matches a channel's size
and modification time makes the migration skip reading it, so an outside repair that keeps both
leaves the channel unmigrated until it changes: it can only make the migration read less.
`statChannels()` is one `lstat` per `channels/<channel>.jsonl` regular file, at most 32 at a time
(`STAT_CONCURRENCY`), and reads no log. The file is not the marker: it never makes a replacement unfinished, and it is
only a hint, so it fails open. A missing file, one that is not a regular file (a link is neither
followed nor removed), one over `MAX_MARKER_BYTES`, or one that is damaged, not JSON, of another
`version`, without a `revision` (a file written before it existed is invalid, so it is as good as
none and nothing migrates it) or not a list of at most `MAX_MARKER_CHANNELS` distinct node ids with a size and a time
each is as good as no record, and `unreadable()` gives `undefined`, so the caller reads the
channels. It is written whole to `channels.unreadable.json.replace` (made with `wx`, synced),
renamed into place and the folder synced, so a crash leaves the old record or the new one and
never part of one. A record with no channel and no failure removes the file, and so does one that
lists more than `MAX_MARKER_CHANNELS` channels (in either list): none is kept, and it does not
throw. A write that fails
does not throw: nothing depends on the record, the store has no problem channel for a
conversation, and a message about it would name a file, so the next open reads the channels as it
would have. `delete` removes it with the conversation folder.

A failure before the first original is moved removes what the attempt made (temporary files, marker,
the originals folder it created) and leaves the conversation exactly as it was. A failure after
leaves the marker. A conversation found with it was cut short: `unfinished()` says so, `pending()`
names the channels of the marker, exactly the set a redo is run for, `originals()` names the
channels it holds originals for (those of the marker, and those of earlier finished replacements:
for reading, not the redo set) and `readOriginal` reads them, so a caller computes the new logs
again and runs `replace` again for the channels of `pending()`. The original of a channel is its kept file when there
is one and its live file when there is not, which is right in every state a channel can be cut in:

| A process dies                              | On disk, for the channel                          | The redo                                                                                 |
| ------------------------------------------- | ------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| before the marker, or at it                 | live original; maybe a `.replace` file; no marker | not unfinished: starts over, removing strays                                             |
| after the marker, before the channel's move | live original, `.replace` file, marker            | writes the `.replace` file again, moves, renames                                         |
| after its move, before its rename           | kept original, no live log, `.replace` file       | writes the `.replace` file again, renames                                                |
| after its rename, before the marker goes    | kept original, new live log                       | writes it again from the original, skips the move, renames over, removes the stale index |

A redo for other channels than the marker names is refused, and a replacement of a channel whose
original is kept and that has no marker is refused too, so a finished migration is never run over
its own result. A marker found is taken for a cut-short attempt: one process serves a conversation,
and the exclusive marker only makes two first attempts race for it. The marker is made before any
original is moved, so one that cannot be used (empty, from a process that stopped between
creating and writing it, not valid, or not a non-empty list of at most `MAX_MARKER_CHANNELS`
distinct node ids: `tree` and `usage` are not) proves nothing was moved: it is removed and there is
none, but only when the originals folder is absent or empty; otherwise it is an error and no
decision about the data is guessed. Only a marker that is a regular file of at most
`MAX_MARKER_BYTES` is read: a link, a pipe or a device, or a bigger file, is refused (`failed`),
whatever the originals folder holds, and is neither followed nor removed. The originals folder must be a real directory: a link or a file in its
place is refused (`failed`) before anything is moved. The replacement runs before the
conversation's readers and writers exist (at reopen): each rename is atomic, but a read started
during it may see some channels old and some new, and a channel between its two renames as having
no log. A channel forgets what it kept (last entry, counts, index places) when its files are
swapped, so appends after it are numbered from the new log.

The caller is `AgentChannelMigration` (`@sheavly/runtime`, see its
[migration](../../runtime/docs/migration.md)), which the host runs once when it reopens a
conversation, before the repair of lost channels: it computes the new logs from the live logs, or,
for an unfinished replacement, from `originals()` and `readOriginal`, and calls `replace` once for
all the channels it changes. Its tests run the same migration over this store (files, including a
failure after the marker that is redone) and over the in-memory fake, and compare what they leave.

`FileConversationStore` and the in-memory fake in `@sheavly/testing` run one shared contract test
(`describeChannelLog`, `describeChannelLimits`, `describeChannelMigrations`, which also holds a store
to the record of what could not be migrated), so a store that
follows it follows the contract another engine (a SQLite database, #246) is held to. The cut-short
states of a file are the file store's own tests, which stop a process at each step with a hook the
migration class takes in its constructor (`MigrationStepHook`; a store passes none).

### Creating a channel set

`ConversationStore.createChannels({ id, channels })` makes every channel of a conversation that has
none, all at once, and answers `{ created }`. Each channel is a name (a node id, `tree` or `usage`,
checked as every channel name is) and its whole log as an `AsyncIterable`, which is taken one
entry at a time: a log of any size is written without being held, and each entry is held to the
rule an append is (`checkedChannelEntries`: `opened` first, cursors without a gap, no entry over
`MAX_CHANNEL_ENTRY_CHARS`) and to the limits (one channel's bytes, the conversation's bytes, the
number of channels: `quota`). It is for a conversation that is not live, the way `replace` is: it
runs on the `tree` channel's queue, so two sets made at once are made one after the other, and
before that queue slot ends, even when the call failed after the commit, every channel forgets what
it kept and the quota counts again from disk, so a conversation that had none and now has some is read, appended to and counted as it is.

Every log is written to `channels.importing/<channel>.jsonl` (files `0600`, the folder `0700`, each
made new with `writeNewJsonLog` and synced), then read back: its entry count and its last cursor must
equal what its iterable produced. Only then is the folder synced and renamed to `channels`. That one
rename is the commit point, so a reader sees no channels or all of them. No `.idx` file is written:
it is a cache that the first process to read a channel rebuilds, and a staged log is never the
reason to trust one.

- **Present.** A conversation whose `channels/` holds anything answers `created: false` and is not
  touched (the files and their times stay as they were), so a second call, or a call after a run that
  finished, is a no-op. A `channels/` with nothing in it holds no channel, as `channels()` says, and
  is replaced; one that is a file or a link is refused (`failed`).
- **A stray `channels.importing/`** (a run that died) is removed unread before anything is written:
  it is only ever staging.
- **A failure before the rename** (a quota, an entry that breaks the rule, an iterable that throws,
  the disk, a log that does not verify) removes the staging folder, leaves `channels/` absent and
  every other file of the conversation as it was, and rejects with a `StoreError` (`quota`,
  `invalid`, `out_of_order` or `failed`). Its message names channels, cursors and counts, never what
  an entry held and never a path; what an iterable or the disk threw is the error's `cause`. A
  cleanup that also fails is an `AggregateError` with both.
- **A failure after the rename** (the sync of the conversation folder) is `failed` too, but the set
  is committed and is never removed: the staged files were synced before the rename, so a crash at
  that point leaves no `channels/` or a whole one, and either is consistent. The caller learns that
  the rename's durability could not be confirmed; a retry answers `created: false` because the set
  is there.
- **Not found.** A deleted conversation, and one with no index, is `not_found`; nothing is made.

The caller is the host's reopen of a conversation stored before the channel layout (an index, a
`stream.jsonl`, a `history.jsonl` or the oldest form's `history.json`, and no `channels/`): when
`channels(id)` is empty and the stream has an entry, it builds the set from the stream and the
user messages (`userMessagesForMigration`) with `PreChannelBuilder`, reading the stream through
`streamForMigration` (`@sheavly/runtime`, see its
[migration](../../runtime/docs/migration.md)) and creates it before anything reads the channels.
The stream, the histories and `outputs/` stay where they are and are not modified by this build,
which `createChannels` guarantees by writing nothing but `channels/` (the chain's last step may
rewrite a history later, once, for an old notice shape). A set that could not be created
leaves the conversation without channels, and the reopen goes on as it did before the layout; the
next open finds channels (the reopen writes its own) and does not try again. A conversation with
channels, whatever they hold, is not given a set.

A conversation that has agent channels and no `tree` channel (stored before the tree existed) is
given that one channel by `addChannel` (`addChannelLog`, `channel-set.helper.ts`), and nothing else
is read or changed. It is staged and checked as a set of one is, in its own folder
(`channels.adding/<channel>.jsonl`, written, synced, read back and compared with what the entries
said; the name is not `channels.importing/`, so an add never clears what a cut channel set left and
a set never clears an add's), within the room the other channels leave (`conversationBytes` less
their sizes, and the channel count), and then that one file is linked into `channels/` (`link`, which
fails when the name is taken, never a rename, which would replace): the link is the commit, so a cut
run leaves no log or the whole one, a staging folder a dead add left is removed unread, and a call
for a channel that has a log answers `created: false` and changes nothing. That holds when the log
is made by another process between the first look and the link too: the link finds it, the other's
file stays byte for byte, and the answer is `created: false`. A `channels/` that is a link or a file
is refused (`failed`) and nothing is written through it. The folder syncs after the link may fail
with the log in place, which a retry finds. It runs on that channel's own queue and counts the quota again
before the slot ends. `describeChannelAdds` is its contract test (both stores run it); the file
store's `channel-add.test.ts` fails each step with the same hook (`ChannelSetStepHook`) that
`ConversationChannels.addOne` takes and a store never gives.

Whether a conversation has channels is `channels(id)` (the names of the logs it holds) or
`migrateChannels(id).statChannels()` (each log's size and modification time); neither reads a log.
The in-memory fake keeps the same contract, and a failed write told to it (`failWith`) fails the
set before anything is kept, so it has no failure after the commit. `describeChannelSets` is the contract test both stores run; the staging folder, the modes and
the cut-short writes are the file store's own tests, which fail a step with a hook
(`ChannelSetStepHook`) that `ConversationChannels.createSet` takes and a store never gives.

## Concurrency and crashes

- **One change at a time, in and across processes.** Every read-modify-write of a file (config,
  credentials, permissions, `DocumentFile`) goes through `LockedChange`: a `SerialQueue` for the
  callers in this process and a lock file (`<file>.lock`, `file-lock/`) for other processes on the
  same `~/.sheavly`. The lock is taken over when its process is gone or it is older than
  `LOCK_STALE_MS`, and a wait longer than `LOCK_WAIT_MS` fails naming the lock file. Permissions
  share one lock for their folder.
- **Append-only logs have one writer.** The history logs are not locked: a
  conversation belongs to the one process serving it, and a second writer would count its own
  `seq`. A refused or out-of-order append is how that would show.
- **Crash consistency is a write order, not a journal.** Decided for #272: no journal. Per
  conversation the channels and the histories are the record; the index follows
  (`interrupted` is computed on read, a cut-off last line is trimmed). A crash can lose the newest
  derived write, never leave the files disagreeing in a way a reopen cannot repair.
- **A failed write is retried, never silently sticky.** `ConversationKeeper` (host) keeps what
  could not be stored at the front of its queue and writes it first, in order, on `recover`.
  `Conversations.send` recovers before it refuses a prompt with `storage_failed`, so a disk that
  has mended is not held against the conversation. The first failed write also publishes a
  `storage_failed` event (once per failure, never ending the run), so a UI can say the chat is not
  being saved before the next prompt is refused. Only the keeper's failure refuses a prompt: a
  channel writer that failed is announced once and takes no more entries until a reopen starts new
  writers, and the conversation goes on.
- **A damaged `config.json` names its path.** A start that must read it fails as `not_set_up`
  with the file in the message; a start on a named profile never reads it.

## The queue

`FileConversationStore.queue(id)` is a conversation's `queue.json`: the lines waiting in its queue,
`{ queued: string[] }`. It is a separate document from the history logs, so pending input never
reaches model input or a summary, and it survives a restart. Reopening a conversation reads it and
starts none of it until the next line is sent; the host's queue decides when a line becomes a
prompt. It shares the
`DocumentStore` wrapper with the shell state and is removed with the conversation.

## Shell state

`FileConversationStore.shell(id)` is a conversation's `shell.json`, beside its history logs: one
JSON document that its main session and sub-agents share. The harness keeps the agents' working
root in it (`@sheavly/workspace`'s `WorkingRoots`); storage holds no opinion about what is in it.
Every call for one id gets the same `DocumentFile`, so changes by several agents go through one
queue and never erase each other, and a write is atomic and private like the other files. It is
removed with the conversation. A write that arrives after `delete` still recreates the folder, as
the other files do; that is tracked in #241.

## The format of a stored conversation

Every conversation carries a version of the form its files are in, and one module owns what turns
one version into the next: `conversation-format/`. The version is a small `format.json` beside
`index.json` (`{ "version": n }`), not a field of it: the index is the wire type of the stored
listing, and its keeper rewrites the whole file from its own record, which would drop a field it
does not know. A conversation with no `format.json` is placed by what its folder holds
(`DETECTION_RULES`, names from two listings, no file read): one stored as a stream (a `stream.jsonl`
and no channel) is version 0, one with channels, a `stream.jsonl` and no `tree` channel is version 1,
one with a `tree` channel is version 2, every other one that has an `index.json` (a new empty one,
the oldest history alone, the half form with channels and neither tree nor stream) is version 3, so
the index step is asked about its index, one with no index and a `history.jsonl` or an `agents`
folder is version 4, so the history step is asked about its histories, and a folder with neither is
version 5, the latest.
The detector never reads a channel: what an agent channel's first entry says is the item model step's
to find out. Nothing is written for a conversation at the latest version, and for one at an earlier
version only when a step moves it, so an existing conversation is read as it always was.

- **One way to a store.** `openConversationStore` is how application code gets a conversation
  store: the raw `FileConversationStore` behind it is decorated (`UpgradingConversationStore`) so
  every conversation is made current before any call that reads or writes it (`history`, `channel`,
  `channels`, `migrateChannels`, `createChannels`, `addChannel`, `shell`, `queue`, `outputs`,
  `attachments`, `legacyStream`, `streamForMigration`, `userMessagesForMigration`, `writeIndex`,
  `rename`); `makeCurrent(id)` asks for exactly that and nothing else, and answers what the run
  did (`MadeCurrent`: the version it had and has, the steps that ran, whether it stopped at a step
  with nothing to do yet, the optional step that failed), so a caller that migrates on request
  (the host's migrate) can make the chain run first; `delete` waits for an upgrade under way and
  then deletes, whether or not that upgrade
  worked; `list`, `get` and `logSink` pass through, since a listing must not upgrade every
  conversation it names. Handles that are given at once (`channel()`, `history()`, `shell()` …) wrap
  each call, as the backend's placed store does. One upgrade runs per conversation at a time:
  callers that arrive meanwhile share it. `harness/no-raw-conversation-store` fails an import of the
  raw store anywhere else.
- **The steps.** `FORMAT_STEPS` is the ordered list; `FORMAT_VERSION` is derived from the last
  step, so it cannot disagree with them (`chainProblems` checks the chain is contiguous from 0, and
  the runner refuses a chain that is not). A `FormatStep` goes from `n` to `n + 1`, touches one
  conversation only through `ConversationFiles` (named files of its folder, read as streamed JSON
  lines or as one small JSON document and replaced whole by a staged write and one rename, plus the
  store's own channel creation), and is idempotent: it may be cut short anywhere and is run again from
  the start. The chain has five steps, in the runtime's `format-steps/`. `stream-to-channels` (0 to 1) gives a conversation
  stored as a stream its channels and tree through `createChannels`, the one rename that makes the
  set. Besides the files it reads the conversation's index, its stream and its user messages through
  the port, which is the store's legacy-aware reader, so a step holds no copy of the stream schema yet.
  `tree-for-channels` (1 to 2) gives a conversation that has channels, a stream with an entry and no
  tree its tree (`ExistingChannelsTree` through `addChannel`: staged in `channels.adding/` and linked
  only if the channel is not there), reading the stream and the first entry of each channel through the
  port (`legacyStream`, `readChannel`). A conversation converted from a stream has its tree from the
  first step, so the second finds the work done (`satisfied`) and only the version moves.
  `item-model-for-agent-channels` (2 to 3) moves the agent channels of a conversation that has a tree
  to the item form (`AgentChannelMigration` through `migrateChannels`: the marker
  `channels.migrating.json`, the originals kept in `channels.before-items/`, the record
  `channels.unreadable.json`). It reads the first entry of each channel through the port
  (`readChannel`, closed after it) to find an agent channel in the earlier form that the record does not
  name, or finds the marker of a cut-short replacement and resumes it from the originals. It never
  refuses a conversation for a channel it cannot read: that channel stays in the earlier form, the
  record names it, the readable channels linked to it are held back with it, and the version moves
  (the readers take both forms). A conversation with no tree is not stamped. A conversation that is
  already in the item form (every conversation the old path has opened) costs one listing and one
  read of a first entry per channel, and gets its `format.json`. A converted conversation's
  `format.json` is `{ "version": 3 }`, written after the channels; one cut short before the version
  write has its channels and tree and no file, and the detector reads it as version 2 (it has a
  tree), so only the last step is asked, finds the work done and writes the file. One stamped 1 or 2
  (written by an earlier step alone) is moved on at its next access. A conversation the chain stops for
  before the last step (an empty stream, no index) is refused, so nothing is opened. An agent channel
  left in the event form (unreadable, or because a transient read failure kept the step from
  converting it) is not converted later: the host runs no migration of its own, the step stamps 3
  and never revisits, and the reopen reads such a channel as unreadable.
  `index-effort` (3 to 4) rewrites an index that holds `mode` (the key an older version wrote for the
  reasoning effort) to one that holds `effort`: the same value in the same place among the keys, every
  other key kept as it was (`updatedAt` and `title` above all, so the conversation keeps its place in
  the listing), the file replaced whole through `replaceJsonDocument`: the temporary file beside it
  is synced, renamed over the index, and the folder synced (the same helpers as `replaceJsonLines`),
  so a power loss after a batch of thousands cannot leave an empty index. A document is read whole
  only up to `MAX_JSON_DOCUMENT_BYTES`, and the step is `optional`: a failed write leaves the
  conversation at version 3 and open (the old shape stays readable), remembered by the
  failed-upgrade memory, told once as `conversation.format_step_skipped`; a conversation that ends
  at 4 is one with a readable index (none for a folder with no index, and a damaged index stays at 3
  and is looked at again at every call). It carries FROZEN
  copies of both index shapes in its folder and imports no live schema and not the tolerant reader;
  its result is checked against the frozen current shape too, since the live schema could drift. It
  reads one small file: an index in the old shape applies, one in today's shape is `satisfied` (the
  normal case: every conversation saved since, which only has its `format.json` moved 3 to 4), one with
  both keys is today's (the new key has always won) and is left as it is, and one that is missing,
  damaged or in neither shape is neither (the store's own readers judge it as they do today): nothing
  is written and no version is stamped. The four values of `mode` are the four of `effort`, so no value
  is mapped.
  `history-notice-shapes` (4 to 5) rewrites a history (`history.jsonl` and each
  `agents/<session>.history.jsonl`) that holds a notice in the shape an older version wrote (a task
  snapshot with no `kind`, in a `task-finished` notice or in the `notices` of a `tasks-finished` one) to
  today's, the one rewrite in place of a large file in the chain. It scans each history line by line,
  one line held at a time, parsing only the lines that name a notice, and writes a file only when a
  line needs it: the file goes through the port's `rewriteTextLines` (a temporary file beside it,
  synced, the original kept as `<history>.before-5`, a second name of the same bytes made with a hard
  link so nothing is copied, or a copy when the file system cannot link (`keepFileOnce`), one rename
  over the history, the folder synced). A line that needs no
  change is copied as the bytes it has, a line that does is written again from its JSON with only the
  snapshots changed (`kind: 'task'` last in the snapshot), so `seq`, the line count and the order of
  the keys are what they were; a last line with no newline (a crash cut a write off) is copied
  without one, for the writer to trim. A history that changed while it was rewritten (an append) is
  not replaced, and one that is a symbolic link is not rewritten. The backup is kept until the user
  removes it (nothing runs again for a conversation at version 5) and can be older than the history.
  The step is NOT optional: a failed rewrite refuses the conversation, which is opened only once the
  rewrite can be made. It carries `rewritesWritableFiles`: once the runner opened a conversation in
  this process because an optional step skipped, a writer may hold its history, and the runner does
  not ask the step again until a restart. A conversation
  with a damaged history (a line that names a notice and is not a JSON record, or is past the line
  limit, or a main history that is a link) is not rewritten or stamped, and is REFUSED (`not_current`)
  at version 4, since the step is neither due nor satisfied. A conversation left at version 3 by the
  optional index step is never asked this step, so a damaged or symlinked history on it is not
  judged. A conversation
  with no history, or with none in the old shape, is stamped 5 and nothing is written. The step
  carries a frozen copy of the old shape and its mapping and imports no live schema or reader; the
  readers keep the live mapping until the layer that removes the workarounds.
- **The listing's peek (the one reader that still sees an old form).** `list` and `get` pass through
  the decorated store without upgrading, since a listing must not upgrade every conversation it names.
  They read each index with the tolerant reader (`legacy-effort`), which stays until the last layer
  of the migration work deletes the workarounds: that layer replaces it with a peek that reads the
  index with the index effort step's frozen old shape (a reader exported by the step's folder, since
  live code does not copy a step's shape), and the listing then reads exactly one file per
  conversation, as it does now. Until then the old index is read as today's by the tolerant reader,
  nothing is written, no `format.json` is made, and opening the conversation rewrites the index
  (`index-effort-listing.test.ts`).
- **The order that keeps the version behind the data.** The runner reads the version (or asks the
  pure detector, `detectFormat`, for a conversation with no file, from the names its folder holds),
  refuses one newer than the steps lead to before it touches anything, and for each step runs it,
  checks its result (`verify`), and only then writes the version file, atomically (a step that
  does not apply is neither run nor stamped). A conversation cut
  short at any point is therefore at the version it had, or at the step's target with the step's work
  whole; the crash tests (`format-crash.test.ts`) die and fail at each of those points and at the
  version write, and a second run writes nothing (the chain writes nothing; the channel readers'
  `.idx` caches, which a read of a channel over one index block writes on its first scan from either
  path, are not the chain's and are left out of that claim). When the detector's evidence is ambiguous it
  answers the lower version and the steps run again, which is safe because each is idempotent.
- **Refusals.** A version newer than the code, a version file that cannot be read (not
  `{ "version": <whole number> }`, over its size cap, not JSON), a step that throws, a step whose
  result fails its check and a step that is not optional and cannot run for the conversation (no
  input, or a read the disk refused) are each a `ConversationFormatError` (`@sheavly/core`, a
  `StoreError`) with a closed reason (`newer_version`, `unreadable_version_file`, `upgrade_failed`,
  `step_check_failed`, `not_current`) and one line that names the conversation by id and holds no path
  and nothing stored. The last one reads "stuck at format n: step X cannot run for it (it has no
  input, or a read was refused), so it was not opened; earlier steps may already have run; run
  `sheavly conversations migrate`, or fix the conversation and try again". Nothing is opened, but
  the steps before the refusing one keep what they did (a stamped `format.json`, channels, a tree). A
  stream file that is empty (0 bytes), or holds one torn line, beside an index and no channels, and a
  stream-only conversation with no readable index entry, are refused this way. A refusal for the version is not remembered:
  the next call looks again. A failed step (`upgrade_failed`, `step_check_failed`) is remembered by
  the runner (`FailedUpgradeMemory`) with the size and modification time of the files a step reads
  (the index, the stream, the history, and the channel logs: the sorted `*.jsonl` names with their
  size and time, never the `channels` folder's own time, which a step's temporary `.replace` log
  would move at every access), taken before the step ran: while those are unchanged, for at
  most a minute, the same refusal is answered at once and the stream is not read again, so a UI that
  polls a damaged conversation does not re-read it at every poll; a repaired or replaced file is tried
  at the next call. The memory keeps at most `MAX_REMEMBERED_FAILED_UPGRADES` conversations (the
  oldest goes first), `RefusalMemory` logs a refusal once per reason until the conversation becomes
  current (at most `MAX_REMEMBERED_REFUSALS` conversations) and `delete` forgets the conversation. A
  transient read refusal on an agent channel's head makes the item model step not satisfied
  (`headFailed`), so the conversation is refused until the memory expires (a minute); permissions are
  not part of the evidence key, so a `chmod` that fixes the read is seen only then.
- **A step with nothing to do yet.** A step may have `applies`, asked before `run`: `false` (the
  stream step says it for a conversation with no readable index entry or a stream with no entry)
  stops the chain there, writes no version file and tells nothing as upgraded. The conversation stays
  at the version it had and is not remembered as current, so the next access asks again, at the cost
  of the detector's listing and the step's cheap check. When the step is not optional the call is
  refused (`not_current`: nothing opens, and the refusal is remembered while the files are
  unchanged); when it is optional (the index step) the conversation opens as it is, at the step's
  `from` version, and the steps after it are not asked. A step that does not apply may still say its work is ALREADY DONE
  (`satisfied`, asked only after `applies` said `false`): the runner then moves the version to the
  step's target without running or checking it and goes on to the next step (the tree step says it
  for a conversation that has a tree). That differs from a step whose INPUT is missing (no index, an
  empty stream), which answers `false` to both and is never stamped. A step must not say `satisfied`
  for work that is not there, since the version would run ahead of the data. A listing a step asks
  for that fails (a `channels` folder that denies listing) is not due either: nothing is stamped and
  a step that is not optional refuses the conversation (`not_current`), asked again when the files
  change or after a minute; damage in the data refuses as `upgrade_failed`. The detector counts the names its directory listing shows, whereas the store counts
  the regular files with a valid channel name, so a `channels` folder of links or invalid names can
  read as having channels to the detector and as having none to the store.
- **Frozen fixtures.** Each form is kept as a committed conversation folder
  (`__tests__/__fixtures__/v<n>/<name>/`, never regenerated, its hash pinned) that the matrix test
  runs through the chain: it reads whole under the current strict schemas, leaves no marker or
  staging file and is not written by a second run.

New conversations are not stamped at their first write yet: with no step, version 0 and no file
mean the same thing, and the first write of a conversation is not one place (a history append can
come before its index). The stamp belongs with the first step, which makes the version a fact a
new conversation has.

## What lives here

Everything the harness keeps for the user, under one root an app passes in (`~/.sheavly`): their
conversations, models, credentials, profiles and settings. Each kind of data gets its own store
over the same two functions, `readJsonFile` and `writeJsonFile`, so how a file is read and
replaced is decided once.

```text
~/.sheavly/
  config.json                            # profile bindings and global terminal preferences
  settings.json                          # global extension settings, written by hand
  trusted-workspaces.json                # shared: trust is about a repo, not a provider
  logs/backend.jsonl                     # the server's log: failures with no conversation
  permissions/<workspace-key>.json       # shared: what run_command may do in a folder
  profiles/<profile-id>/
    profile.json                         # identity, lastModelSelection and modelEfforts keyed by UUID
    settings.json                        # this profile's extension settings, written by hand
    models/<model-id>.json               # one file per model: { id, name, adapter, ...fields }
    credentials.json                     # { [model-id]: { apiKey } }, the only file with keys
    workspaces/<workspace-key>/
      conversations/<conversation-id>/        # one folder per conversation
        index.json                            # the index entry
        stream.jsonl                          # read-only legacy: only a conversation from before the channels has one
        history.jsonl                         # the main session's history log
        log.jsonl                             # the conversation log: run failures and the backend's
        shell.json                            # working root shared by the agents
        queue.json                            # lines queued behind a running prompt
        outputs/                              # complete command output logs
        attachments/<ref>.bin                 # an attachment's bytes, named by its reference alone
        attachments/<ref>.json                # its record (media type, name, facts, size), written last
        channels/<channel>.jsonl              # one channel's log: a node's, the tree's or usage's
        channels/<channel>.idx                # where its lines start, for a restart (a cache)
        channels.importing/<channel>.jsonl    # only while a new channel set is written: staging, never read
        channels.adding/<channel>.jsonl       # only while one channel is added: staging, never read
        channels.before-items/<channel>.jsonl # a replaced channel's original, kept (not counted)
        channels.migrating.json               # only while a replacement runs or was cut short
        channels.unreadable.json              # what a migration could not do, with each log's stat (a hint)
        agents/<session-id>.history.jsonl     # a sub-agent's history log
```

Everything on disk is named by an id, never by what a person typed (`<profile-id>` and
`<model-id>` are lowercase UUIDs; `<workspace-key>` is a hash of the workspace's real path). A
person's names (`work`, `Astra 6`) are inside the files, as labels.

**Attachments** (`ConversationStore.attachments(id)`, `FileAttachmentStore`) keep the bytes of the
files a conversation's messages refer to. The file names come from the reference (a UUID the store
makes) alone, never from the file's name or media type, which live in the record. The bytes are
written first, to a temp file created exclusively, flushed and renamed, then the folder is flushed
(a file system that refuses a folder flush with `EINVAL`, `ENOTSUP`, `EPERM` or `EBADF` is
tolerated; any other failure removes the renamed file too); the record follows the same way, so a record always has its bytes. Bytes with no record, a record
with no bytes (a delete that stopped partway) and temp files are a crash's, and are removed at the
first put once they are an hour old; younger ones may be another process's write in flight, so
they stay and their bytes count toward the quota. A read opens the record and the bytes with
`O_NOFOLLOW | O_NONBLOCK`, requires a regular file (so a planted link or pipe fails and never
blocks), caps the record at 64 KiB, reads at most the recorded size plus one byte, checks the
record against `storedAttachmentSchema` and the bytes against the recorded size, and answers
`unavailable` (cause kept, no path in the message) for anything damaged, never a success. Only
storage failures (file errors, system errors with an `E…` code such as `ENOSPC`) are
`unavailable`; any other error, Node's `ERR_*` codes included, is a bug and is rethrown. Only
`ENOENT` is a missing path; a parent that is not a folder (`ENOTDIR`) is `unavailable`. A reference that is no UUID or has no files is `not_found`. A put for a conversation
whose folder is not there is `not_found`: only `attachments/` is made, never the conversation's
folder. Past 1 GiB or 5,000 files a put is `quota_exceeded`, counted from disk once and then as
puts are accepted; a failed write, or a failed delete, drops the count so the next put measures
the folder again. Puts run one at a time, so a burst cannot pass it. `delete(ref)` runs in the
same queue, so it never overlaps a put or another delete: it resolves for a malformed, unknown,
deleted or retired reference, checks both names are regular files before removing anything (a
link, folder or pipe under either name is `unavailable` and left alone), removes the record first
and the bytes last, the reverse of a put, so a crash between the two leaves bytes with no record
(a stray the first-use cleanup removes once old, never a record without bytes and never a delete
that comes back), and subtracts the file and its bytes from the counted usage; a record that does
not check, or bytes that are missing, were never counted as an attachment, so the count is dropped
and measured again, as after a failed delete. Deleting the conversation
retires the store (a put whose turn comes while it is retired is `unavailable`, one whose turn
comes after `resume` works, and a put already running finishes first, since `retire` waits
through the queue; `resume` is called only when the delete reached `retire` and then failed, and
a repeated failed delete of an already deleted id does not lift the deletion), removes the folder with the rest, and
drops the store: `attachments(id)` of a deleted id is then a retired one (put `unavailable`, read
and info `not_found`). Another process writing the same folder can at most overshoot the quota.

`profile.json` stores the latest model/effort pair in `lastModelSelection` and the last effort of
each model in `modelEfforts`. `ProfileRegistry.rememberModel` writes both together, using the
profile write queue and atomic file replacement. Omitting an effort restores that model's previous
effort, or medium for a new model. Renames preserve both preferences, and profiles remain separate.
A key `profile.json` does not define, such as an old `lastModelId`, is dropped on read and not
written back. Stored conversation indexes keep their own `modelId` and `effort`, so resume does not
take another conversation's latest preferences.

Files written before "mode" became "effort" are read as the new form: `modelModes` and
`lastModelSelection.mode` in `profile.json`, `mode` in a conversation's `index.json`, and `mode` on
a session update and its session snapshot in `stream.jsonl` (`legacy-effort/`). Nothing rewrites
them on its own; a profile or index is saved in the new form the next time its store writes it,
and a stream, being append-only, keeps its old lines and is read this way every time. When both
keys are present the new one wins. A queue line (`prompt_started`, `prompt_refused`) written before
a queued line had a message id is read with a placeholder id, since nothing waits on a stored entry.
A stream written by the first versions is read as today's too (`legacy-effort/legacy-task.utils.ts`),
by shape and nowhere else:

| Old entry                                                                                                                     | Read as                                      |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| a task snapshot with no `kind`, in `task_started` and `task_ended` entries, and in `task_running` and `task_completed` events | the same snapshot with `kind: 'task'`        |
| a `harness_notice` of `task-finished`, or of `tasks-finished` holding some                                                    | the same notice, its snapshots read as above |
| a `summary_failed` event with no `kind`                                                                                       | the same event with `kind: 'generation'`     |

The first versions only had commands as background work and their snapshot named no session, so a
snapshot without a kind is a command; a service cannot be told from one in that form and is read as a
command too. A summary then failed only when the summarizer did, which is `generation`. Nothing is
dropped and nothing is invented: a snapshot that has a `kind` keeps it, valid or not, and an entry
that matches none of these shapes is refused with the same content-free error as before, so the
reader is no more permissive. The other notices of those streams (`agent-report`, `running-tasks`,
`context-usage`) were already in today's form. The writers are unchanged.

`parseStoredStreamEntry` reads one stored stream line and gives a `LegacyStreamEntry`
(`@sheavly/core/store/legacy-stream.types`) in today's form or undefined. No code outside the
package reads a stored stream now (the terminal's replay no longer does); the package's own
readers (`legacyStream`, the migration) apply the same schema, and `parseStoredStreamEntry` is
exported for any reader that needs it and is deleted with them. Core's `legacyStreamEntrySchema`
(`@sheavly/core/store/legacy-stream.validator`) is read-only, goes with the migration, and refuses
the old forms.

**A tool outside the harness may read** `profiles/<profile-id>/profile.json` (its `id` and `name`)
and each conversation's `index.json` (the fields of `StoredConversation`: `id`, `title`, `modelId`,
`effort`, `workspace`, `profile`, `status`, `startedAt`, `updatedAt`), read-only, to list profiles
and their chats. Nothing else here is a contract: not the other files, not the rest of
`profile.json`, and not `<workspace-key>`, a hash of the real path that a reader finds by listing
`workspaces/`, never computes. Readiness and validation are the backend's (`GET /setup`).

Terminal preferences live in `config.json` under `terminal`: `reducedMotion` and `bell` are
optional booleans. Missing preferences mean animated activity and no terminal bell.
`ConfigStore.setTerminalSettings` replaces them through the same write queue as profile bindings.
Renaming, switching or deleting a profile does not change them. Missing preferences keep the
animated default.

- **A missing file is "nothing stored"; anything else wrong with a file is an error** that names
  it (`StorageFileError`). A store never starts from empty over a file it can't read: that would
  overwrite what the user has with the next write.
- **A write replaces the file whole.** It is written to a temp file beside it and renamed over it,
  so a crash or two writes at the same moment never leave half a file. The temp name is unique
  per call; a failed write removes it, and if that fails too both errors are reported.
- **Files are plain, flat JSON a person can edit.** That is why a read ignores a byte-order mark
  and accepts CRLF line ends, which Windows editors add.

## Every operating system

Linux, macOS and Windows are all supported, so a module here follows these rules. Each is
something that works on the system the code was written on and fails on another:

- **Modes are POSIX.** `PRIVATE_FILE_MODE` (`0600`) and `PRIVATE_FOLDER_MODE` (`0700`) keep the
  user's data to the user on Linux and macOS. Windows ignores them: there it is the permissions
  of the user's profile folder, where `~/.sheavly` lives, that keep others out. Never claim
  `0600` as the protection in a doc or a message; a test of a mode skips itself on Windows.
- **Windows refuses a rename while another program holds the file** (a virus scanner, an indexer)
  for a moment, with `EPERM`, `EBUSY` or `EACCES`. `replaceFile` tries again a few times; any
  write that replaces a file goes through it.
- **Names on disk come from ids, never from what a person typed.** A model's file is its
  lowercase UUID (`<uuid>.json`): it has no character a file name can't hold, no reserved name
  (`CON`, `NUL`, `COM1`), and no case, so macOS and Windows (case-insensitive) and Linux
  (case-sensitive) agree on which file it is. A name that has to come from something else (a
  workspace's folder) is made from a hash of its real path plus a readable part cut to a few
  characters, never the path itself: a path holds `:`, `\` and `/`, and a long one passes
  Windows' 260-character limit.
- **Paths are built with `node:path`**, never by joining with `/`, and a path kept in a file is
  not compared as text across systems (`C:\Users\x` and `c:\users\x` are one folder).
- **The home folder is `os.homedir()`**, never `HOME`, which doesn't exist on Windows. `sheavlyHome`
  (`home/`) is the one place that picks the user's folder: `SHEAVLY_HOME` (an empty one counts as
  not set), else `.sheavly` in that home. A store takes the root it is given and never reads env.
- **Sorting does not use the system's locale.** `readdir` lists in the system's order and a
  default `Intl.Collator` follows the machine's language, so the same profile would list
  differently on two machines. A listing sorts file names by code and labels with a fixed locale.
- **A folder holds litter.** `.DS_Store` and `._*` files (macOS), `Thumbs.db` and `desktop.ini`
  (Windows), `*~` and `.swp` files (editors). A store reads only what it names: `<id>.json`, and
  nothing hidden.

## The model store

Optional `identity: { model, family? }` records the model chosen in setup, independently of its
display label and hosting deployment. It belongs in the file's envelope, like pricing, and never
enters the adapter definition. Existing files without it read unchanged; there is no implicit
identity inference or migration. The choice does not certify which weights a cloud deployment serves.

A model may include `pricing` alongside its identity, with `input`, `output`, `cacheRead` and
`cacheWrite` in USD per million tokens. It is envelope metadata, not an adapter definition or a
secret. Usage and cost estimates are stored in the usage channel, so reopening a conversation uses
its recorded costs rather than recalculating them with newer rates.

A model may also include `contextWindow`, its context size in tokens, in the same envelope. It is
read and written like `pricing` and never enters the adapter definition. A file without it reads
unchanged; the host decides what window a model without one is told. `native`, the media types
the model takes as they are, is envelope metadata in the same way (an empty list is a model that
cannot see images).

`ModelStore` is a profile's `models/` folder, one `<model-id>.json` each, flat so a person can
read and edit it. It is the pattern a store of hand-editable files follows:

- **`list()` never fails over one bad file.** It returns the models that read cleanly and a
  problem for each file that did not (damaged, not what a model is, or an `id` that isn't its
  file's name), each naming the file. People edit these files; a typo in one must not take the
  others down, and must not be silently skipped either.
- **`get(id)` fails for a bad file.** Asking for a model that exists but can't be used must not
  look like asking for one that isn't there.
- **A file is its id.** `<id>.json` holds the model with that `id`; a copy made by hand keeps the
  old `id` inside, so it is refused, not served as a second model under a new name.
- **A key never goes through it.** The store has no adapter and can't tell a key from a field;
  `AdapterRegistry.validateDefinition` refuses one first, and credentials have their own store.

## The credential store

`CredentialStore` is the only file with keys in it (`credentials.json`, `{ [model-id]: { [field]:
value } }`, the field names being whatever the adapter calls its secrets). It is built so a mistake
here cannot become a leak:

- **A key is never in an error.** Node's own message for a file that is not JSON quotes the text
  around the fault, which in this file could be a key; for it the message is fixed and carries no
  `cause`. A file of the wrong shape is named by the path of the field only.
- **A file open to others is refused**, as `ssh` refuses a key file: the keys in it may already
  have been seen, so the message says to restrict it (`chmod 600`) and to replace them. It is left
  as found. Where the system has no modes (Windows) nothing is checked, and the protection is the
  user's profile folder.
- **Our own writes are always private.** The file is made `0600` in a `0700` folder, and a
  replace keeps it so.
- **Writes are queued and locked** (`LockedChange`). Setting a key reads the file and writes it
  back whole, so two at once, here or in another process, would start from the same file and the
  second would erase the first's key. A write that fails does not hold up the ones after it.
- **Nothing can overwrite a file that can't be read.** A write reads first, so a damaged or open
  file stops it instead of being replaced by one holding a single key.
- **`fieldsSet()` says which fields are set, not their values**: all a UI needs to show "a key is
  set", with no way to read it back.

## The config store

`ConfigStore` is `config.json` at the root: `{ defaultProfile, workspaces: { <workspace-key>:
<profile-id> } }`, ids only. A workspace not bound uses the default; with neither, `profileFor`
says `undefined`, which is what onboarding is for.

- **A workspace key is a hash of its real path**, so it can name a folder on any system.
  `workspaceKey` lowercases a Windows path and makes its separators alike (`C:\Users\X\Proj`,
  `c:\users\x\proj\` and `C:/Users/X/Proj` are one folder), and keeps case elsewhere. Its value
  is pinned in a test against `sha256sum`: changing it would orphan every stored conversation.
- **Config never points at a profile that is gone.** `forgetProfile` takes a deleted profile out
  of the default and every binding. It touches config only: a profile's keys, models and
  conversations are inside its own folder, so deleting the folder deletes them.
- **Changes are queued and locked** (`LockedChange`), as for credentials, and a file that can't be
  read stops a change instead of being replaced.
- **`workspaceKey` is the one key function.** Profile bindings key a workspace's real path with
  it, and permissions key the real path of the repo's main worktree with it (the backend's
  `permissionRoot`, so every worktree shares one mode). Trust (`@sheavly/workspace`) is keyed by
  the real path per worktree, since a worktree's `.sheavly/` can differ. These scopes differ on
  purpose; what must not differ is how a path becomes a key, which is here.

## The permission store

`PermissionStore` is `permissions/<workspace-key>.json` under the root: `{ root, mode, allow }`
for one workspace, where `mode` is `ask`, `always_ask` or `allow_all` and `allow` the commands the
user allowed for good (`git log *`). It is not under a profile, since a folder's permissions are
the same whichever profile runs in it, and never in the repo, where the agent could edit it.
Nothing stored is `ask` with nothing allowed, and reading writes nothing.

- **A file is trusted only under its own name.** The name is the hash of `root`, so a file copied
  to another workspace's name is refused, not read as that workspace's grants.
- **A write can't make a file the next read refuses.** The result is checked against the schema
  first (no empty entry, no entry starting with `*`), and a file that can't be read stops every
  change instead of being replaced.
- **Changes are queued and locked** (`LockedChange`, one lock for the folder) and read the file
  fresh, so a mode set while conversations run applies to their next command.

## The profile store

`ProfileStore` is the `profiles/` folder: one `<profile-id>/` folder each, with a `profile.json`
(`{ id, name }`) and everything of that profile inside, its models, its keys and its conversations.
It lists the way the model store does (a folder it cannot use is reported by name and the rest
load; see `listing/`), and a folder is its id, so a copy made by hand is refused.

- **Deleting a profile deletes its folder.** That is what keeping a profile's keys inside it buys:
  nothing of a deleted profile is left on disk, with no list of what to clean up. `remove` is
  retried while another program holds a file in it (Windows). It tells the config nothing: the
  caller also calls `ConfigStore.forgetProfile`.
- **A delete is bounded by its id.** The folder is `profiles/<id>` and an id is parsed as a UUID
  before it is a path, so nothing that could name another folder reaches `rm`. A link is removed as
  the link, never emptied through, and no link inside the profile is followed out of it. A profile
  folder that is a link is listed, since a profile kept in a synced folder is one.
- **Hidden folders and files are not profiles.** `.git`, `.Trash`, `.DS_Store`, `Thumbs.db`.

## The profile registry

`ProfileRegistry` is the one door to all of this: the profiles, the config and each profile's
models and keys. The backend uses it and not the stores under it, because the stores each do one
thing and don't keep each other in step: removing a model through `ModelStore` leaves its key
behind, and deleting a profile folder leaves the config naming it.

- **`delete(id)` forgets the config first, then removes the folder.** If the folder can't be removed
  the profile is still there, unbound, and deleting it again finishes the job. The other order
  could leave the config naming a profile that is gone. `profileFor` also falls back from a
  profile whose folder was deleted by hand, so a workspace is never left with nothing to use.
- **`setDefaultProfile` and `bindWorkspace` check the profile inside the same queue as `delete`**,
  so a delete cannot land between the check and the config write and leave config naming it.
- **`open(id)` returns one `OpenProfile` per profile.** Its credential store queues writes in memory,
  so two on one file would erase each other's keys; the registry is what guarantees one, even for
  two opens at the same moment.
- **An open profile keeps a model and its key together.** `removeModel` removes the key first (a
  failure then leaves a model without a key, not a key for nothing), `putSecrets` refuses a model
  the profile doesn't have, and every write checks the profile still exists, so one deleted in the
  meantime is not recreated as a folder holding one key. That check is not atomic with the write; a
  folder left by a delete landing in between is listed as a problem, and deleting it clears it.
- **It is a key holder.** `getSecrets` hands a key to whoever asks, so `harness/no-key-holder-import`
  keeps its import to the backend app, exactly as for the credential store.

## The settings files

`SettingsFiles` reads the user's two own settings files: `settings.json` at the root (global) and
`profiles/<profile-id>/settings.json`. They are written by hand, so nothing here writes them. Each
read returns `{ text, file }`, or `undefined` for a file that is not there, which is an empty layer
(a profile with no folder included: that the profile exists is the registry's to say). The text is
not parsed: the setting grammar belongs to `@sheavly/extension`, which storage sits below and must
not import, so the caller parses it with `file` as the source of its messages.

- **A file that cannot be used is a `StorageFileError`** naming the file and the reason, never its
  content: it is a folder or another kind of file (refused before opening: a FIFO that is there
  when the file is examined cannot block the read; a regular file swapped for a FIFO between the
  `stat` and the read is not covered, since only the user's own folder can do that), it is over `MAX_SETTINGS_FILE_BYTES` (64 KiB, the same figure as the settings file
  contract, defined here because the contract is above storage), it cannot be read, or it is not
  valid UTF-8. The file is read once.
- **A profile id is checked as a profile id** (a lowercase UUID) before a path is made, so `..`, a
  separator, an empty or absolute value throws an `UnsafePathError` and nothing is read.
- **`ProfileStore` does not look at it.** `list()` reads only each folder's `profile.json`, so a
  `settings.json` beside it is neither a problem nor a profile, and `remove` deletes the profile's
  folder whole, the settings file with it.

## The discovery file and the server's presence

`discovery-file/` holds `server.json`, the file a running server writes so clients on the machine
find it (where it listens, the token that opens it, which instance it is), in the runtime folder
`serverRuntimeDirectory` chose, beside the lock socket. Its shape is the protocol's
`discoveryFileSchema`. It holds a token, so it is its own module and does not use `writeJsonFile`.

- **Writing** (`publishDiscoveryFile`): the folder must pass `checkPrivateDirectory`, a value the
  schema rejects or that would not fit the reader's cap is refused before anything is written, and
  a folder at the target is refused. Any other entry there (a link, a FIFO, a socket) is replaced
  by the rename, which never follows a link, so a stale one cannot keep the server undiscoverable.
  The value is written to `server.json.<pid>.<id>.tmp` made with `O_EXCL` (a planted link fails,
  never followed), flushed, set to 0600 through the open handle (so a umask can neither widen nor
  strip the mode) and renamed over the final name: a reader sees a whole file or none. A failure
  removes the temp file only if this call made it. A sweep first removes the temp files of
  publishes whose process no longer runs (a pid outside 1..4194304 counts as not running), and
  `removeDiscoveryFile` sweeps the same way, because a crash can leave a 0600 temp file holding
  the token. The result is a value (`published`, `refused`, `failed`); no message holds the token.
- **Reading** (`readDiscoveryFile`) is the mirror, and the only way to read it: the same folder
  check, then `O_NOFOLLOW` (and `O_NONBLOCK`, so a FIFO is refused, not waited on), then the checks
  on the open handle (a regular file, ours, closed to others, at most `DISCOVERY_MAX_BYTES`), so
  nothing can be swapped between check and read. A later `formatVersion` is `newer`, anything else
  that does not parse is `invalid`; no result but `found` holds the file's text or the token.
  Searching several folders and proving the holder is alive is `findRunningServer`, below.
- **Removing** (`removeDiscoveryFile`) reads the file the safe way and deletes it only when its
  `instanceId` is the caller's: a successor's file stays. The read and the delete are two steps,
  so a successor that publishes between them loses its file; that is reachable only after a crash
  takeover, because removal runs before the lock is released.
- **`ServerPresence`** is the lifecycle a backend calls: `claim` (the runtime folder, then the
  lock), `publish` (only while the lock is held), `remove` (only our own file), `release`. Only a
  `held` claim should stop a server; a folder or lock that cannot be used, and any failure to write
  or remove the file, is a warning through `log`, and a method never rejects. `release` waits for a
  claim still in flight and closes the instance: a later `claim` answers `unavailable` without
  acquiring anything. `held` carries a `FirstServer` (pid, url, version, never the token) for
  `describeHeld`'s message, which prints only the server's origin, never a login, path or query.

### Finding the running server

`server-finder/` is the other side of the file: `findRunningServer` finds the server of a home
without a URL or a token, and reads and probes only (it creates, changes and removes nothing).

- **Candidates** (`serverRuntimeCandidates`, in `server-runtime/`): the folders a server of the
  home may have published in, in the order a client looks: `$XDG_RUNTIME_DIR/sheavly/<hash>` when
  the variable is an absolute path, then the home folder (by its real path). It creates, checks
  and changes nothing, and a home that does not exist yet is listed by its absolute path; the
  reader judges each folder.
- **The probe** (`probeServerLock`, in `server-lock/`): connects to the lock socket of that folder
  and returns `held` (accepted), `free` (refused or missing: the process is gone) or
  `inconclusive` (a timeout or any other error). It reuses the lock's own connect and never
  listens or unlinks, so it is safe on a live server's socket. The Windows named-pipe branch is
  written and not tested, like the lock's.
- **The finder**: per candidate it reads the file with `readDiscoveryFile`; if that is not
  `found` it records why and goes on. A `found` file with a `free` lock is stale and one with an
  `inconclusive` lock is doubtful: both are recorded and the handshake is never called, so no
  token is handed out on doubt. A `held` lock calls `verify`, which is passed in because a library
  package may not depend on `@sheavly/client` (an app passes `verifyServer`; the finder's types
  mirror its `VerifyResult`, and a test in the backend fails if they drift). `verified` returns
  `found`, the only result with the token; `version_mismatch` is remembered while the next
  candidate is tried and returned when none verified; `wrong_server` and `no_handshake` are
  recorded; a handshake that throws or does not settle within `timeoutMs` (5 s unless set; it is
  also handed an `AbortSignal`) is recorded as `no answer`, by its error's class name alone and
  only for a short allow-list of names (any other is "an unknown failure"). An answer that is not
  one of the four shapes (`undefined`, a non-object, an unknown status, a missing field, a text
  that quotes the token) is read as `no handshake`, and a `version_mismatch` is rebuilt from its
  four fields, so nothing else a handshake returned is copied. `none` carries one `Reason` per
  candidate (a folder and a typed problem with a message), and `describeNone` renders them as
  lines for a CLI. No reason, message or log line holds the token or the file's text, whatever
  the injected `verify` answers or throws; tests check this for a handshake that lies, and for
  every non-`found` result with a known token.
- **What it does not decide**: the URL's host is not restricted. A file in the user's own private
  folder is the user's own data, and the always-on server may bind elsewhere, but the finder hands
  the token to a caller who will send it to that address: a hostname there is open to DNS
  rebinding and a remote host would receive later token-bearing requests. Only the user can write
  the file (the folder is owner-only).
- **Limits**: when two servers of one home are both live (the runtime-directory limit above) the
  first candidate, the runtime folder, wins. A plain file, a directory, a FIFO or a dangling link
  at the lock socket path reads as `free`, so a file there is called stale. A runtime path too
  long for a socket makes the probe `inconclusive`: a server in that state runs without a lock
  and is not found; there is nothing to do yet but a shorter home path. A server whose process is
  stopped (SIGSTOP) still accepts into its backlog, so the lock reads held and the handshake then
  times out after 5 s: `none` with `no answer`, and no token sent. A graceful stop leaves empty
  `sheavly/<hash>` folders (no files) in the runtime directory. The worst case of a call with two
  candidates is about 2 × (1 s probe + 5 s handshake) = 12 s, shortened by `timeoutMs`.

## Adding a store

A store is a module folder here (`<kind>-store/`), a class over a root folder it is given. It
reads and writes through `json-file/`, names its files from ids, and says in its test what it does
when a file is missing, damaged or being replaced. Add its row to the README, and export its file
kind with `npm run export -- packages/storage <kind>` if it has none yet.

## Naming and deleting

A store never builds a path from an id by hand, and nothing here calls `rm` itself. Every path a
store reads, writes or deletes comes from `safe-path/`, which checks what it was asked for before it
touches the disk. A recursive delete with a wrong path (an empty one, a variable that was never set,
an id that is really `../x`) is not undone, and a write to one overwrites a file; the same bug that
makes one dangerous makes the other, so they share the rules. Each throws an `UnsafePathError` and
touches nothing when:

- **The name is not an id.** `namedPath` makes the path of `<id><extension>` in a folder, and only a
  lowercase UUID and a plain extension (`.json`) pass, so nothing holds a separator, a `..`, a glob
  or a reserved name, whatever the type of the value says: a type is not proof for a value that
  came from outside. Reads, writes and deletes of a model or a profile all name their file this way.
- **The root is not a place for a store.** A store checks the folder it is given when it is built
  (`assertSafeRoot`): a relative one would silently mean wherever the process runs, so the same
  store would read and write somewhere else after a `cd`; the top of a file system is no place
  for our files.
- **The place is not the store's own** (deleting a folder). `removeFolder` takes only a folder
  directly inside the store's folder (`profiles/<id>`), never the store's folder, a folder above
  it, a relative path, the home folder, or the folder that holds it. The path is resolved first
  (`..` applied), and what is checked is what is deleted. A store folder reached through a link
  must not really be the top of a file system.
- **It is not the kind of thing asked for.** `removeFile` is never recursive, and leaves a folder
  with that name alone.

`writeJsonFile` and `appendJsonLine` take any path by design (the config and the trust document
have a fixed name and no id in it); their callers choose the path, and a store chooses it with
`namedPath`. The one other `rm` is `writeJsonFile` discarding the temp file of a write that failed: a
non-recursive remove of `<file>.<uuid>.tmp`, a name that function made itself a moment before, so it
can't name anything else. The test helpers' `rm` removes a folder the test just made. The tests of
this module hold the rules: each was broken on purpose to see a test fail.

Tests run in a temp folder and never touch the real `~/.sheavly`. CI runs on Linux only today;
Windows and macOS behaviour here rests on documented behaviour of the platform, so a change to a
rule above deserves a run on that system.
