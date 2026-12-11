# @sheavly/storage

The user's data on disk: the folder layout under `~/.sheavly`, file-backed stores for
conversations, models, credentials and profiles, and the one atomic JSON write they share. Generic:
it knows nothing about files in a workspace or about code. A store never reads env: an app passes
the root in, and `sheavlyHome(env)` is the one place that says which folder that is.

```ts
import { readJsonFile, writeJsonFile } from '@sheavly/storage/json-file/json-file.helper';

await writeJsonFile({ file: path.join(root, 'config.json'), value: { profile: 'work' } });
const config = await readJsonFile({ file: path.join(root, 'config.json'), schema }); // or undefined
```

| Module                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `json-file/`           | `readJsonFile`, `writeJsonFile`, `writeTextFile`, `removeTextFile`: a typed read, atomic private writes, on Windows too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `model-store/`         | `ModelStore`: a profile's models, one `<model-id>.json` each; a bad file is reported, the rest load                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `credential-store/`    | `CredentialStore`: a profile's keys in one private file; never in an error, never read if open to others                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `config-store/`        | `ConfigStore`: profile bindings and global terminal preferences; `workspaceKey` hashes a real path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `permission-store/`    | `PermissionStore`: what `run_command` may do in each workspace, a file each under `permissions/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `conversation-store/`  | `FileConversationStore`: a workspace's conversations, a folder each with its `index.json`, histories, `channels/*`, `log.jsonl`, `shell.json`, `queue.json`, `outputs/` and `attachments/`, and a read-only view of the old `stream.jsonl` (`legacyStream`); `parseStoredStreamEntry`: the `LegacyStreamEntry` a stored stream line holds, old forms included                                                                                                                                                                                                                                                                               |
| `conversation-format/` | `openConversationStore`: the one way application code gets a conversation store (the raw `FileConversationStore` is private to the format chain); it makes a conversation current (the version in its `format.json`, the steps of `FORMAT_STEPS`) before any read or write (its last step rewrites a history that holds a notice in an old shape, once, keeping the original beside it as `<history>.before-5`) and refuses one stored in a newer form with a `ConversationFormatError`; `UpgradingConversationStore` is its type; `readFormatVersion`: a conversation folder's version, for code that reads files without a store (replay) |
| `output-store/`        | `FileOutputStore`: a conversation's complete command output, one private log file per command                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `attachment-store/`    | `FileAttachmentStore`: a conversation's attachments, bytes named by a UUID reference with a record beside them; a quota, atomic writes, never follows a link                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `server-log/`          | `serverLogSink`: where failures with no conversation go, `<home>/logs/backend.jsonl`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `document-file/`       | `DocumentFile`: one JSON document in one file for an owner with its own schema; changes go one at a time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `profile-store/`       | `ProfileStore`: the profiles, one `<profile-id>/` folder each; deleting one deletes everything in it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `profile-registry/`    | `ProfileRegistry`: profiles, config and each profile's models and keys, kept in step (the backend's door)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `settings-file/`       | `SettingsFiles`: the text of the user's `settings.json`, global and per profile, edited by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `home/`                | `sheavlyHome`: the user's folder, `SHEAVLY_HOME` or `~/.sheavly`, from an environment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `server-runtime/`      | `serverRuntimeDirectory`: the one private folder for the server's socket and file; `serverRuntimeCandidates`: where to look                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `server-lock/`         | `acquireServerLock`: one server per home, a held socket; `probeServerLock`: look at it without changing it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `discovery-file/`      | `server.json` (publish, safe read, remove) and `ServerPresence`: the lock and the file, warnings only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `server-finder/`       | `findRunningServer`: read, probe and verify (an injected handshake) before the token is handed out                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `listing/`             | `FileProblem`: a stored file that was skipped and why, which a listing reports and does not hide                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `errors/`              | `StorageFileError`: a stored file that can't be read, parsed, validated or written                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

Internal (closed in `exports`): `safe-path/` (`namedPath`, `assertSafeRoot`, `removeFile` and
`removeFolder`: every path a store makes, reads, writes or deletes is checked there), `serial-queue/`
(`SerialQueue`, one change at a time, and `LockedChange`, the one read-modify-write primitive every
store uses: a queue in the process plus a lock file across processes), `file-lock/` (the lock
file behind it), `jsonl-file/` (append and read a stream's lines) and `legacy-effort/` (reads a
`profile.json`, conversation `index.json` or `stream.jsonl` written before "mode" became "effort",
a queue line written before it had a message id, and the task snapshots and summary failures of the
first versions, which had no kind; the stores save a profile or index in the new
form; `parseStoredStreamEntry` reads a stored stream line the same way, and nothing outside the
package uses it now).

Runs on Linux, macOS and Windows; see [Design](docs/design.md#every-operating-system) for what that
asks of every module here.

## Docs

A conversation holds `index.json`, `history.jsonl`, `agents/<session>.history.jsonl`, `channels/*`,
`log.jsonl`, `shell.json`, `queue.json`, `outputs/` and `attachments/`. `stream.jsonl` is read-only
legacy: only a conversation from before the channels has one, `legacyStream(id)` reads it, and
nothing writes it.

Each kept chat gets a private `log.jsonl`: one `LogEntry` (`@sheavly/logger`) a line, written through
`FileConversationStore.logSink(id)`. The backend writes `run.failed`, `hook.failed` and `tool.failed`
there (`failureEntry` makes the entry from a run-feed record) with the conversation, session and
originating user-message IDs, the time of the event and the tool-call ID; a run error carries a
bounded stack and cause chain, and the backend's own errors about the conversation go to the same
file. Prompts, tool inputs and successful outputs are not copied. Credential forms and
identity-shaped text in exception text are redacted. Failures with no conversation go to
`<home>/logs/backend.jsonl` (`serverLogSink`).

Complete command output (`ConversationStore.outputs(id)`, `FileOutputStore`) is kept under
`<conversation>/outputs/<output-ref>.log` (the bytes as captured, stdout and stderr in arrival order)
with `<output-ref>.json` written when the capture ends. A reference is a UUID, never a path, and a
store only opens its own conversation's folder, so another conversation's reference is `not_found`.
Retention: a log lives as long as its conversation, so it survives a reopen and a summary, and goes
when the conversation is deleted, or when the conversation holds its most logs and it is among the
oldest finished ones (evicted in batches, never one still capturing; its reference is then
`not_found`). Deleting a conversation first ends its running captures and refuses new ones, so a
command still printing cannot recreate the folder.
Capture never blocks the command and holds at most 8 MiB waiting for the disk; a log keeps at most
128 MiB, and one conversation at most 1 GiB and 5,000 logs, counted from what is already on disk
when the conversation is reopened. Past a size limit, or after a failed write, the log is marked
`incomplete` with the reason and later output is dropped, so a partial log is never shown as whole.
At the log count the oldest finished logs make room; only if all are still capturing does a new
command run with its full output not stored, which its result says.
Closing a log waits at most 5 seconds for queued writes: a stalled disk marks it `incomplete` (the
end may be missing) instead of holding the task or a cancel. A log with no final record (the
process died mid-capture) is reported `incomplete`. Reads are by byte range and search is a literal
scan in bounded windows, so neither holds a whole log in memory. A writer tells its followers
(`OutputWriter.follow`) each chunk with the byte offset it starts at, after it is written and
counted, so a follower that reads the log when it hears a chunk finds that chunk in it; a chunk
dropped for a limit or after a failed write is never told.

Attachments (`ConversationStore.attachments(id)`, `FileAttachmentStore`) are kept under
`<conversation>/attachments/<ref>.bin` with `<ref>.json` beside it (media type, name, facts, size).
Both names come from the reference, a UUID, never from the file's name. A put writes the bytes,
then the record (each flushed, with its folder), so a record always has its bytes; a read opens
both without following a link or waiting on a pipe, caps the record at 64 KiB, and answers
`unavailable` for anything damaged (a bug is rethrown, not reported as `unavailable`). A
conversation keeps at most 1 GiB and 5,000 attachments (`quota_exceeded` past either), counted from
disk when it is reopened and again after a failed write or a failed delete. What a crash left
(temp files, bytes with no record, a record with no bytes) is removed at the first use once it is
an hour old; younger files may be another process's write and are left, their bytes counted. A put
for a conversation that is not stored is `not_found` and makes no folder. `delete(ref)` removes
the record first and the bytes last (a put's order reversed, in the puts' queue), so a crash
between the two leaves bytes with no record, which the first-use cleanup removes once old; it
resolves for a reference that is malformed, unknown or already deleted, never follows a link (a
link or folder under either name is `unavailable` and nothing is removed), removes a damaged
record with its bytes, and gives the room back in the counted quota. They all go when the
conversation is deleted, after which `attachments(id)` is a retired store: a put is `unavailable`,
nothing is found.

- [Design](docs/design.md): how it works, and how to extend it.
