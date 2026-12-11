# Replay

`npm run replay -- <conversation-folder|run> [options]` draws or summarizes what a conversation
stored, with no backend, no model and no network, and writes nothing. It is a developer tool of
this repository: nothing outside it may rely on its output or on the formats it reads.

```bash
C=~/.sheavly/profiles/<profile>/workspaces/<key>/conversations/<id>
npm run replay -- $C                        # the history the chat would draw, from the channels
npm run replay -- $C --node a2              # one node's channel, the way the chat draws it
npm run replay -- $C --node a1 --from s40   # that channel from its entry s40
npm run replay -- $C --step                 # each change of an extension's views, where it happened
npm run replay -- $C --json                 # every entry of every channel, one JSON object per line
npm run replay -- $C --summary              # what the conversation says about itself, and what is wrong
npm run replay -- last --summary            # a workbook run: its id, its number or `last`
```

The target is a conversation folder (a path: it has a `/` or starts with a dot) or a workbook run
(a bare word is always a run, never a folder in the current directory). A run is replayed from its
`channels.jsonl` ([below](#a-workbook-run-its-log-of-channels)).

## What it reads

A conversation stores a channel for the tree, one for usage and one for each node, in
`channels/<channel>.jsonl`: a line each, in the order that channel was written. Replay lists only
those files (never the `.idx`, `.full` and `.replace` files beside them, nor `channels.importing/`,
`channels.adding/`, `channels.before-items/`, `channels.migrating.json` or `channels.unreadable.json`), reads each a
line at a time and merges them in the order the conversation wrote them: the `order` stamp each
entry carries, an entry with none first (by `at`), then `at`, channel and cursor (`compareEntryOrder`,
the rule the chat's attach uses). The merge holds one entry of each channel, so memory is the number
of channels, not the number of entries: a channel of hundreds of megabytes costs no more than a
short one. A channel holds no file open while it waits: each chunk of 64 KiB is read by opening the
file at the byte where the last one ended and closing it, and at most 32 reads are in flight
(`MAX_OPEN_FILES`), so a conversation of ~900 channels is read under a 1024 `ulimit -n`. A line
longer than 4 Mi characters (`MAX_CHANNEL_LINE_CHARS`; an entry is at most 64 Ki, the biggest line
seen about 64 KB) is not held: it is skipped as it is read and counted like a line that is not an
entry. The tree is folded entry by entry (`applyTreeEntry`) from the empty tree, so each entry is
drawn with the tree as it was then; the tree as it ends is read once first, only to name the nodes
and the main agents, and never seeds that fold (a node's change would then be compared with its own
end state and its card dropped).

The merge never sorts. A channel is expected to be in order within itself; one that is not (an entry
with no stamp after a stamped one, which `compareEntryOrder` puts first) is merged where it comes,
and each entry that compares before the one before it is counted, so the difference from the live
attach's global sort is said and never silent (below).

When the reader of the output leaves (`replay … | head`), replay stops at the next entry, closes its
files and exits quietly: it does not read the rest of the conversation.

Each entry becomes the items the chat's own feed makes of it (`itemsOfAttachedEntry`, the pure
rule in `src/transcript/` that the live client and replay share) and each item is drawn by
`Renderer.item`, in the plain log look. So a replay of a conversation is the history a chat would
draw on attach, as far as the items go, and a test holds it to that
(`replay-channels.helper.test.ts` compares it with the real `attachChannels`).

Without `--node` the log is what the chat shows: the tree, the views and the main agent's channels
(every agent with no parent: the one a reopened conversation has now, and the ones it had before).
A sub-agent's or a command's channel is drawn with `--node <id>`, the views with `--node views`.

What the log does not draw, and why:

- **No "N tools in parallel" line.** A channel in the item form stores each tool call once it has
  finished, not the batch it started in, so the batch is not known.
- **No echo of a prompt, no queue.** `run_started`, `prompt_started`, `queue_changed` and
  `prompt_refused` are drawn by the chat's session, not by `Renderer.item`; they are in `--json`.
- **No approvals and no usage.** The usage channel has no item; it is in `--json` and the summary.
- **Views as text, not as the chat's frame.** The views are drawn by the runtime's text UI, not by
  Ink: no colour, no gutter, the catalogue's text for each component.
- **The plain log look only**, as every replay, the demo and the workbook, never the chat's.
- A channel in the earlier form (loop events, for one that could not be migrated) is drawn from its
  events, and says if it ends with a tool still running.

## Views

An extension's views are stored in the conversation's `views` channel (`channels/views.jsonl`); a
conversation without that file replays exactly as it did before. Replay reads the file; it never
subscribes to anything (no `watchViews`, no client). A view is drawn in the plain log look, as the
runtime's text UI renders it (`⬡ owner — title` and its text, no styling, 80 columns, the `medium`
width class), and every row passes the same escaping the chat's views do. The `⬡ <extension>: <text>`
line an extension's event draws is a different thing and is unchanged.

- **Where a view sits.** At the entry of its first `view_put`, in the merged write order: after the
  entries written before it and before those written after. A view put again after it was removed is
  another view and sits where that put is.
- **What is drawn.** Without `--step`, the view at its last state, once, with `(updated N times)`
  under it when it changed after its first put (the note the chat writes to the scrollback too).
  A view the conversation removed is drawn as it was just before its removal. The later entries of a
  view draw nothing.
- **Indented rows.** Every row of a view's body, the first included, starts with two spaces
  (`VIEW_BODY_INDENT`); the `⬡ owner — title` header, a step's label and the `(updated N times)` note
  do not. A view's own text that opens like one of those (`▎`, `⏺`, `⬡ `, `— s4 patch (rev 3)`,
  `(updated 99 times)`) therefore never stands at the column where replay writes its own lines.
- **A log bound to a node.** A replay reads a file and follows nothing, so a `log` whose `source`
  names a node is drawn as `(live log: <node>)` and the view ends with one body row,
  `(not followed: replay has no live source)`, for each such log. The output of the node is in its
  own channel (`--node <id>`), not in the view.
- **A damaged file that repeats a cursor.** A view's place is the cursor of its first put together
  with its owner, extension and key, and a place is drawn once. A put line written twice is the
  same view put again: the fold refuses the second because its revision is stale (not because of
  the cursor), the refusal is counted, and the view is drawn once. Two different views that share
  a cursor are each drawn once, at that place, in the order their entries are merged. A view
  removed and put again under the same cursor is another view that finds its place taken: the
  first keeps it, and the later one is counted in the views not drawn.
- **How it is found.** A first pass reads the views channel alone (the way `readTree` reads the
  tree) and folds it with the protocol's `applyViewEntry`, so what is drawn is what a client would
  hold; the second pass, the merge, draws each view when it meets its first put. An entry the fold
  refuses is not drawn and is counted: `✗ views: N entries could not be applied to the views and
are not drawn` on stderr. The first pass reports no damage of the file (a line that is not an
  entry, a cut-off last line): the merge pass reads the same file and says it, once, as it does for
  every channel.
- **Bounds.** At most 50,000 entries of the views channel are read (`MAX_REPLAY_VIEW_ENTRIES`; the
  rest is not read, and a line says so), at most 512 views are drawn (`MAX_REPLAY_VIEWS`, counting
  the views that were removed on the way; a conversation holds at most 256 at once) with a last line
  `… N more views not drawn (at most 512)`, and at most 200 rows of a view, plus the
  `(updated N times)` note under it (`COMMIT_MAX_ROWS`, the chat's cap for a view written to its
  scrollback: the label, the body rows and a last row `… N more rows` make the 200). `--step` has a row budget besides (below).
- **`--step`.** Draws each `view_put`, `view_patch` and `view_removed` where its entry stands, as
  it left the view, under a label naming the entry (`— s4 patch (rev 3)`; a removal is
  `— s5 removed (owner-stopped) · ⬡ owner — title`). The states are what the log holds: the host
  already coalesces a view's writes. It needs no first pass, and shows no `(updated N times)`. It
  goes with no `--node` or with `--node views`; with `--json`, `--summary` or `--from` it is
  refused before anything is read, and so is any other `--node`. On a conversation with no views
  channel it draws nothing of views: the output is the conversation's, as without `--step`.
- **The row budget of `--step`.** A `--step` run draws at most 20,000 rows of views
  (`MAX_REPLAY_STEP_ROWS`), counting each step's label, its rows and the blank line before it. The
  first change that would pass the budget and every change after it are not drawn, only counted
  (the fold still reads them, within the 50,000 entries), and one line ends the log:
  `… N more steps not drawn (at most 20000 rows)`.
- **`--node views`, `--from`.** `--node views` draws only the views. With `--from sN`, a view whose
  first put is before the cursor is not drawn (without `--step`).
- **`--json`** writes the views channel's entries as it writes every channel's: unchanged, a line
  each. `JSON.stringify` escapes the control characters, but U+2028, U+2029 and the bidi
  characters pass through as the characters they are: the line is valid JSON, and a terminal that
  is sent it unfiltered shows or obeys them, so do not pipe `--json` straight to a terminal.
- **A workbook run** that has views entries in its `channels.jsonl` draws them the same way.

```text
$ npm run replay -- $C --step --node views

— s1 put (rev 1)
⬡ build — Build
  compiling
  [#-------] 20% (running)

— s2 patch (rev 2)
⬡ build — Build
  compiling
  [####----] 50% (running)

— s3 removed (owner-stopped) · ⬡ build — Build
```

## Flags

| Flag              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--node <id>`     | Only this node's channel: an id the tree holds (`a1`, `c3`, a UUID in a conversation migrated from an older release) or `tree`, `usage` or `views`. An id the conversation lacks is an error that lists the ones it has.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `--from <cursor>` | With `--node`: start at the first entry of that channel at or after the cursor (`s40` for a channel of entries, `b120` for a command's output in bytes). The tree is still folded from its start, so the cards drawn are right. It is checked before anything is read from a channel or written: `s` or `b` and then 1 to 15 digits (a seq, a sign, a fraction or a longer number is an error), and the kind must fit the channel (`s` for the tree, usage and agents, `b` for a command or a service, either for an extension's kind; a node the tree does not hold is not checked). Without `--node` it is an error: a cursor belongs to one channel. A cursor past the channel's last is not an error: replay says `No entries at or after <cursor>.` (on stderr for `--json`). |
| `--step`          | Draw each change of a view where it was written, instead of each view once at its last state ([Views](#views)), within a budget of 20,000 rows. Without `--node` or with `--node views`; refused with `--json`, `--summary` or `--from`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `--json`          | One entry per line, each holding its `channel`, `cursor`, `at`, `type` and its other fields as the channel's schema reads them; without `--node`, every channel's entries in write order, the usage channel's too.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `--summary`       | The summary below. It always covers the whole conversation: `--node` and `--from` are ignored.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `--help`          | The usage text; nothing is read.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

A line of a channel's file that is not an entry of that channel is skipped and said on stderr, once
the channels are read (`✗ channels/a1.jsonl: 2 line(s) are not an entry…`), with the numbers of the
first hundred and never the text; a last line a crash cut off (no newline after it) is not read and
is said too, and so is a channel that is out of order within itself (`✗ channels/a3.jsonl: 2
entries out of order: the replay order may differ from the live one`). This is said also when the
replay fails half-way (a file that vanished: `✗ Could not read channels/a1.jsonl: ENOENT…`, one line
and a non-zero exit, never a stack and never stored text) or the reader leaves: what was found so
far is not lost. Nothing but those lines and the failure goes to stderr, so `--json` and
`--summary --json` pipe clean.

## The summary

`--summary` (text) and `--summary --json` (the object below) read every channel once, one after
another.

| Key                 | What it holds                                                                                                                                                                                                                                                  |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `source`            | `"channels"`                                                                                                                                                                                                                                                   |
| `title`, `index`    | The title in `index.json`, which a rename changes (the channels only know their nodes' titles); `index` is `read`, `missing`, `unreadable` (not JSON, no title, or not a regular file: a link is never followed) or `too large` (over 1 MiB, not read)         |
| `entries`, `kinds`  | The entries in all, and how many of each `type`, over all channels                                                                                                                                                                                             |
| `channels`          | Per channel: `channel`, `entries`, `kinds`, `firstCursor`, `lastCursor`, `closed` (its `closed` entry is there), `outOfOrder` (entries that compare before the one before them in the file)                                                                    |
| `nodes`             | The tree as it ends: `id`, `kind`, `parent`, `state`, `title`, and an agent's `lastOutcome`                                                                                                                                                                    |
| `tasks`             | The commands and services among the nodes: `id`, `command`, `status` (the node's state), `exitCode`                                                                                                                                                            |
| `gaps`              | `{channel, after, next}` for each cursor that does not follow the one before it: an entry missing from a numbered channel, a byte offset that goes back                                                                                                        |
| `truncatedLastLine` | The names of the channels whose last line is cut off                                                                                                                                                                                                           |
| `invalidLines`      | `{channel, lines, count}` for each channel with lines that are not an entry: the first hundred line numbers, and how many there were                                                                                                                           |
| `run`, `outcome`    | The newest run of the newest main agent that has run (a reopen makes a new one with no run yet): `none`, `open` (a `run_started` with no `done` or `run_failed` after it: cut off, or still going) or `ended`, and how it ended (`done`'s reason, or `failed`) |
| `usage`             | The conversation's total as the usage channel last said it (`node_usage.total`), when it said one                                                                                                                                                              |

The text form ends with `Findings:`, one line for each of: no tree channel, a missing or titleless
or too large `index.json`, a channel that does not start at its opening, a cursor gap, a run with no
end, a cut-off last line, the lines that are not an entry and the entries out of order; `none` when nothing is wrong. Every title and
id is escaped as the chat escapes them, so a stored string never writes a control sequence.

## A workbook run: its log of channels

A workbook run is not a conversation folder: it has no `channels/`. It saves the entries of all
its channels in one file, `channels.jsonl` ([the workbook](workbook.md#what-a-run-saves)), one entry
per line in the order they arrived, each holding its own `channel`. Replay reads a folder that has
no `channels/` but has that file as a run's log (a plain file; a conversation's own channels are
read first, whatever else the folder holds):

- **The entries are not merged.** The file is the arrival order, so replay reads it a line at a
  time and draws the entries in that order through the same path as a conversation's
  (`drawReplay`: the tree folded from the empty tree as the entries come, each entry's items drawn
  by `Renderer.item`). A test holds it to the chat's own history: the same conversation, written as
  a run's log, draws what the real `attachChannels` gives (`replay-run-log.helper.test.ts`).
- **`--node`, `--from`, `--json` and `--summary` mean what they do for a conversation.** `--node`
  names a channel that has entries in the file; without it the log is the tree and the main agent's
  channels, as the chat shows them, and `--json` writes every line as it is. A run has no usage
  channel and no `index.json`, so the summary has no title (`index` is `missing`) and no usage.
- **Arrival order is not checked.** The entries of different channels are not ordered by anything a
  cursor says, so no entry is reported out of order; a cursor gap within a channel is still found by
  `--summary`. A line that is not an entry is skipped and a cut-off last line is not read, both said
  on stderr naming `channels.jsonl`, never the text.
- **It costs two reads of the file**: one for the tree as it ends and the channels there are, which
  name the nodes and the main agents, and one to draw.

## A folder with no channels at all

Replay reads channels and nothing else, and never migrates. A folder with neither a `channels/`
folder nor a run's `channels.jsonl` is refused with one line on stderr (`refuseUnreplayable`) and
exit code 1, and nothing is written to stdout:

| The folder holds                                                     | The line says                                                                                                      |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| a conversation's `index.json`                                        | it has no channels and how to migrate it: `sheavly conversations migrate`                                          |
| a conversation's `index.json` and a `channels/` with no channel file | it has an empty channels folder: remove it, then migrate (the migration skips a conversation that has `channels/`) |
| a run's `run.json`                                                   | the run was saved before the channel recording and cannot be replayed any more                                     |
| neither                                                              | there is nothing to replay: it expects `channels/` or a run's `channels.jsonl`                                     |

The line names the folder and never anything stored in it. A node is named with `--node`, and
`--from` takes a channel cursor.
