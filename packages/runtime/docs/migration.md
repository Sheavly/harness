# Migrating a stored agent channel to the item form

`transformAgentChannel({ channel, entries, named, mintItemId? })` (`migration/`) turns the entries of
an agent's channel of the earlier form (loop events, no `format` on `opened`) into the entries of
the item form. It is pure: no store, no files. Nothing calls it yet; a later change wires it to the
store and the host.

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

| Old entry                                                                                          | New                                                                                                                                                      |
| -------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `text_delta`                                                                                       | Adjacent entries of one `messageId` are merged into message items of at most 8,192 code units, cut at a code point, reason `completed`, `messageId` kept |
| `reasoning`                                                                                        | A reasoning item                                                                                                                                         |
| `tool_result`, `task_running`                                                                      | One tool item at the result's place; its `turn` is that of the start it pairs with, or the count of `turn_end` entries of the run when none waits        |
| `tool_call_started`                                                                                | Dropped when its result comes; an `interrupted` tool item (header only) when it never settled                                                            |
| `event_omitted`                                                                                    | A result or task stub that names its call: an omitted tool item (no description); a start stub is a start; others cannot be placed and are counted       |
| `tool_batch`                                                                                       | Dropped                                                                                                                                                  |
| everything else (`opened` with `format`, `updated`, `run_started`, `usage`, `turn_end`, `done`, …) | Unchanged but for the cursor                                                                                                                             |

A message item is yielded where its run of text ended, before the entry that ended it. Items are
built with `itemEntry`, so each fits an entry as the writer makes it; one it refuses is counted
(`item_refused`) and the channel goes on.

A call waits for its result across its turn's `turn_end` (the loop releases results after it). It is
`interrupted` when a later turn's first call, `run_started`, `done`, `closed` or the end of the log
comes first. A repeated provider call id pairs with the first waiting start of that id.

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
stub that names no call, and a stub of text or reasoning.
