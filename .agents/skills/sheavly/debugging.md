# Debugging a run

Start from what the run stored. Everything a conversation did is on disk, so read it before guessing.

## Where the data lives

`~/.sheavly`, or `$SHEAVLY_HOME` when set:

```
~/.sheavly/
  config.json                    the default profile and which profile a workspace uses
  trusted-workspaces.json        workspaces whose `.sheavly/` code may run (fingerprints)
  logs/backend.jsonl             the server's log: failures with no conversation (startup, scratch)
  permissions/<workspace-key>.json   SENSITIVE: command approvals, shared across a repo's worktrees
  recovery/                      by-hand repair material, not written by the harness
  profiles/<profile-id>/
    models/<model-id>.json       a model's non-secret settings
    credentials.json             SECRET: never read, print or paste it
    workspaces/<workspace-key>/conversations/<conversation-id>/
      index.json                 id, title, modelId, mode, workspace, profile, status, startedAt, updatedAt
      stream.jsonl               only a conversation of an earlier release has one: its combined stream, read for the migration and never written (a new conversation has none)
      history.jsonl              the model's history, per session
      log.jsonl                  the conversation's log: failed runs, hooks and tool calls (written as the run feed's events arrive) and what the backend logged (a failed request or background run)
      queue.json                 { queued: [...] } lines typed while a prompt ran
      shell.json                 the conversation's working root
      channels/                  tree.jsonl, usage.jsonl and <node-id>.jsonl, one channel each (a conversation stored before them gets them when it is first reopened)
      agents/                    sub-agent histories
      outputs/                   captured command output
```

The workspace key is a hash of the workspace path, so find a conversation by searching `index.json` for the title or the workspace instead of computing it.

Elsewhere: `workbook/runs/<id>/` (a workbook run: its metadata, `channels.jsonl` (every entry of the tree's and of each node's channel as it arrived, one `{ channel, cursor, at, type, … }` per line, which `replay` reads), `events.jsonl` (the loop events the checks read, derived from those entries: no text deltas, reasoning or tool batches, `seq` counted in file order, and a tool result too large to keep is empty and marked `omitted`), `transcript.txt`, the final conversation, `result.json` (with how many results were left out and how complete the capture is: `capture`); a run without `result.json` did not finish; a run saved before channels has `sessions.sse`, the old stream, instead of `channels.jsonl`), `MODEL_CALLS_FILE` (opt-in log of model requests: SENSITIVE, it holds prompts and may hold more; read it by field, never print it whole), and `~/.cache/sheavly-harness/chats/<chat-id>.json` (the dev hooks' per-chat state: files edited, hints shown).

## Reading a conversation

`history.jsonl` lines are `{ seq, entry }`. A history an older version wrote may hold a `task-finished` or `tasks-finished` notice whose task has no `kind`: it is read as a `task` and the file is left as it is, so seeing it on disk is not a damaged history. A line the reader refuses fails with a `StoreError` that names the line and never shows it: read that line with `jq` yourself. `log.jsonl` lines are log entries (`@sheavly/logger`): `level`, `event`, `time` (epoch milliseconds), `service` and the fields of that event. The failures of the conversation's runs are `run.failed`, `hook.failed` and `tool.failed` (service `storage`), written one line each as the run feed's events arrive, with `time` the event's own, `sessionId`, `messageId`, `conversationId`, `modelId` (the model that session ran on) and, for a tool, `toolName` and `toolCallId`; they have no `seq` and are not also on stderr. If the log could not be written, the backend says so once as `conversation.failure_log_failed` (code `write_failed`) and the run goes on, so a missing line then means the write failed, not that nothing failed: read the agent's channel for the `run_failed` and `hook_failed` events and the tool calls whose result is an error. The backend's own are `api.request_failed`, `prompt.failed`, `conversation.wake_run_failed`, `extension.problem` and the like (each module's `LOG_EVENT` is the catalogue, with a `LOG_EVENT_MEANING` each; [logging.md](logging.md) says how entries are made). An `error` is `{ name, message, stack, code?, causes: [...] }`: read `.error.causes` before the top message. Nothing rotates or trims a log: delete it by hand if it grows. It is a diagnostic projection, not a record: a last line torn by a crash is not trimmed (the next line is appended after it, so `jq` may error on that line: `jq -R 'fromjson?'` skips what does not parse), and a failure whose line was lost in a crash is not written again.

A sub-agent's own history (its log in the conversation's `agents` folder, named for its session) that the reader refuses is what a reopen meets when a completed sub-agent's report is still owed (its `agent-report` notice never reached the main history). The reopen does not guess: a history with no entry gives an `interrupted` notice with an empty report, and so does a history file that is missing (it reads as empty: a deleted or lost file cannot be told from a sub-agent that never wrote, so check that the file is there before trusting an empty `interrupted` report); a history the store proved damaged (a gap in `seq`, a line that is not JSON or not a record, a line past the cap) gives a `failed` notice whose report says the sub-agent completed but its stored history could not be read, so the report is lost, and a `conversation.stored_channels_problem` warning in `log.jsonl` with code `agent_report_lost` and the `sessionId`; a read the disk refused (EIO, permissions, a folder at the file's path) writes no notice, logs the same event with code `agent_report_owed` and the `sessionId`, and leaves the report owed, so fixing the cause and reopening again delivers the real report. The warning holds the session and the code, never a line. To see what is wrong, read the file by hand: `jq -R 'fromjson?' <that file>` skips lines that do not parse (compare its record count with `wc -l`, and look at the `seq` values for a gap), and `awk 'length > 33554432 {print NR}'` names a line past the cap. A report lost this way is not recoverable from the notice; check what the sub-agent may already have changed before starting its work again.

A conversation is stored as a tree and channels, and the chat and `replay` read those: `channels/tree.jsonl` holds what exists and what the conversation said (a node opening, updating or closing, a prompt starting or refused, the queue, approvals, a server restart, an extension's event), `channels/<node-id>.jsonl` one node's own entries (an agent's `run_started` with the prompt's text, one `item` for each completed reply, reasoning or tool call with its result, a `done` or `run_failed` event, its `closed`; a command's `closed` with its exit code), and `channels/usage.jsonl` the usage after each model call (`node_usage`, with the conversation's `total`). Every line is `{ channel, cursor, at, type, … }` and, when the host stamped it, `order`, a position in the one write order of the conversation across its channels; a cursor is `s<n>` for a channel of entries (numbered from 0, no gaps) and `b<bytes>` for a command's output. A node's id is short (`a1`, `c3`, `s5`) or, in a conversation migrated from an older release, whatever it was. No stream is written beside the channels. A conversation stored before the channel layout has no `channels/` until it is reopened, and the reopen then builds them from its old `stream.jsonl` and the histories (the originals are not changed, and the stream is never written to). A transcript that is empty after `--resume` of such a conversation means the migration failed: look for `conversation.stored_channels_problem` with code `pre_channel_failed` (a closed `reason` and counts) in its `log.jsonl`, and for `conversation.pre_channel_migrated` when it worked. A failed migration is not tried again (the failed reopen wrote channels of its own, and a later open leaves a conversation that has channels alone), unlike the earlier-form channel migration, which retries a transient failure because its conversation already has channels it can leave as they were; to migrate again, remove the conversation's `channels/` folder (a copy of it, not the only copy) and reopen.

`npm run replay` reads the stored files and nothing else: no backend, no model, no network, nothing written, never `credentials.json`. It takes a conversation folder (the one holding `channels/`) or a workbook run (its id, its number, `last`, or its folder holding `channels.jsonl`, whose entries are read in the order they arrived and drawn as a conversation's are); [the terminal's replay doc](../../../apps/terminal/docs/replay.md) has every flag and the shape of its JSON:

```bash
C=~/.sheavly/profiles/<profile>/workspaces/<key>/conversations/<id>
npm run replay -- $C --summary             # the title, nodes, entries per channel and type, usage, and what is wrong
npm run replay -- $C                       # the tree and the main agent, merged in write order, as the chat draws its history
npm run replay -- $C --node a2             # one node's channel (an id the summary lists, or tree, usage)
npm run replay -- $C --node a1 --from s40  # that channel from its entry s40 (b<bytes> for a command)
npm run replay -- $C --json                # one entry per line, every channel in write order, to pipe into jq
```

`--summary` is where to start: its `Findings` flag a cursor that does not follow the one before it, a channel that does not start at its opening, a main agent's run that started and never ended (no `done` or `run_failed` after its `run_started`: cut off, or still going), a cut-off last line, lines that are not entries (a line over 4 Mi characters is one) and entries out of order within their channel (the merge never sorts, so the replay order may then differ from the live one), which replaces looking for them by hand; its title is the one in `index.json`, which a rename changes (`unreadable` or `too large` when that file is a link or over 1 MiB). A line that is not an entry is skipped and said on stderr, so a replay shows what it could read; the same goes if the replay fails half-way (one line, non-zero exit) and for `--from`, which is checked before anything is read (`s`/`b` and up to 15 digits, of the kind the channel has) and says `No entries at or after <cursor>` for one past the end. A conversation of ~900 channels is read with at most 32 files open at once, and `replay | head` stops reading when the reader leaves. The log has no "N tools in parallel" line (a channel stores each tool call once it has finished) and does not echo a prompt: `--json` has the `run_started` and `prompt_started` entries with their text. The recipes below read the channels and the other files directly:

```bash
jq -c '{cursor, type, order}' $C/channels/a1.jsonl                              # one agent's entries, without their text
jq -c 'select(.type == "item" and .item.kind == "tool_call" and .item.result.isError) | {cursor, tool: .item.name}' $C/channels/a1.jsonl
jq -c 'select(.type == "event" and (.event.type == "done" or .event.type == "run_failed")) | {cursor, event: .event.type, reason: .event.reason}' $C/channels/a1.jsonl
jq -c 'select(.type | startswith("node_")) | {cursor, type, node: .node.id, state: .node.state}' $C/channels/tree.jsonl
jq -c 'select(.type == "node_usage") | .total | {calls, inputTokens, outputTokens}' $C/channels/usage.jsonl | tail -1
```

`npm run replay` reads channels only. A conversation with no `channels/` (never reopened since the channel layout) is refused with one line that says to run `sheavly conversations migrate [id…]` (it migrates one or every stored conversation without reopening it or changing its `updatedAt`), and a workbook run with no `channels.jsonl` (saved before the channel recording) is refused with a line that says it cannot be replayed any more; both exit 1. Such a run's `events.jsonl`, `show` and `step` still work. The recipes below cover the other files:

```bash
jq -c '{event, level, time, error: .error.message}' $C/log.jsonl                # every logged failure, one line each
jq -c 'select(.event == "api.request_failed") | {route, status, name: .error.name, causes: [.error.causes[].message]}' $C/log.jsonl
jq -r 'select(.event == "prompt.failed") | .error.stack' $C/log.jsonl           # the stack of a failed prompt
jq -c 'select(.level == "error")' ~/.sheavly/logs/backend.jsonl                 # failures with no conversation
jq -c '.queued' $C/queue.json
```

Stored streams, histories and `outputs/` hold whatever the model and the tools saw, which can include secrets, and `replay` prints them as the live run did. Read what you need (`--summary`, a `--from` range, or `jq` projections of `--json`), and never paste whole entries into a chat or issue.

The field names under `.event` and `.update` are those of the protocol schemas (`packages/protocol/src/event/event.validator.ts`, `packages/protocol/src/session/`, `packages/protocol/src/task/`); read the schema before relying on a field. These recipes use only the keys listed above.

## What to look for

| Symptom                            | Look at                                                                                                                                                                                                                                                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| the run "hangs"                    | the last `run_state` event of the main agent's channel and the `node_*` entries of `channels/tree.jsonl`: a running command or agent holds a run open                                                                                                                                                                                              |
| a sub-agent never reported         | its node on `channels/tree.jsonl` and its own channel (`channels/<node-id>.jsonl`), and its history under `agents/`                                                                                                                                                                                                                                |
| a sub-agent is gone after a reopen | `channels/tree.jsonl`: a reopen restores sessions from the tree (agent nodes by `sessionId`, `session_released` entries), and a node with no `sessionId` comes back as lost (the log's `conversation.stored_channels_problem`, code `restore_gaps`, says how many). Compare the two restores on a copy with `apps/backend/src/compare-restores.ts` |
| no `done` at the end               | the `run_failed` event of the agent's channel and its node's last state on the tree: a failed run may end without a `done`                                                                                                                                                                                                                         |
| a tool failed                      | `tool.failed` in `log.jsonl` (its `toolName` and `toolCallId`), then the `tool_call` item with an error `result` in the agent's channel (the recipe above)                                                                                                                                                                                         |
| the client got a bare `internal`   | `api.request_failed` in the conversation's `log.jsonl` (or `logs/backend.jsonl` with no id): its stack and `causes`                                                                                                                                                                                                                                |
| a background prompt or wake failed | `prompt.failed` or `conversation.wake_run_failed` in `log.jsonl`; clients only saw the session go idle `failed`                                                                                                                                                                                                                                    |
| the model forgot something         | `history.jsonl`: was it summarised? A checkpoint is a `summary` entry                                                                                                                                                                                                                                                                              |
| a hook or AGENTS.md did not apply  | `hook.failed` in `log.jsonl`, the `context_added` and `hook_failed` events of the agent's channel; the working root in `shell.json`                                                                                                                                                                                                                |
| a queued line did not run          | `queue.json`: reopening a conversation shows queued lines and runs none of them                                                                                                                                                                                                                                                                    |
| approvals                          | the approvals on `channels/tree.jsonl` and `permissions/<key>.json`                                                                                                                                                                                                                                                                                |

## Running and observing the backend

- `npm run serve -w @sheavly/backend` starts the backend. It prints the token if `SERVER_TOKEN` is unset (a secret: never paste it into a chat or issue; set `SERVER_TOKEN` yourself to avoid printing one) and `→ listening on <url>` last. Its settings are env vars: `SERVER_HOST`, `SERVER_PORT`, `SERVER_TOKEN`, `SERVER_DISCOVERY`, `WORKSPACE_ROOT`, `MAX_TURNS`, `SUMMARY`, `CONTEXT_WINDOW`, `MODEL_CALLS_FILE`, `SHOW_MODEL_CALLS` (prints prompts to the terminal), `MODEL_RESPONSE_TIMEOUT_MS`, `MODEL_RETRIES`, `MODEL_RETRY_DELAY_MS`, `SHEAVLY_HOME`, `SHEAVLY_TRUST_FILE`.
- Is a server discoverable? An always-on `npm run serve` (not `SERVER_EXIT_WITH_PARENT=true`, not `SERVER_DISCOVERY=false`) holds its home's one-server lock and writes its discovery file (named server.json) once it listens, in `$XDG_RUNTIME_DIR/sheavly/<12 hex of the home's hash>/` (the home itself when that is unusable), mode 0600, with the token in it: look at it, never paste it. A second server on the same home prints `Another Sheavly server is already running (pid, version, origin)` to stderr and exits 1 (when two start at the same moment the loser can see the lock before the file exists and prints `A Sheavly server holds the lock at <path>; its discovery file could not be read (it has not written one yet)` instead: still exit 1, nothing on stdout); a lock or folder problem is a `Warning:` on stderr and the server runs without a file. A dev terminal's backend takes no lock and writes no file. The default port 4310 moves to a free one when taken (a `→ port 4310 is taken` line, the `→ listening on` line and the file say which); an explicit `SERVER_PORT` that is taken fails. A wrong setting exits 1 before the lock is taken. SIGINT, SIGTERM or SIGHUP, even while starting, removes the file and the lock; a second signal or a kill leaves a file and a `.sock`, and the next start replaces them. Two servers for one home with a different `XDG_RUNTIME_DIR` (set and unset, or two values) do not see each other's lock: if two run, compare the variable in each.
- The API is documented in `apps/backend/docs/api.md` and its schema in `packages/protocol/openapi.json`; call it with the bearer token. Where an error ends the backend logs it once through `@sheavly/logger`: to the conversation's `log.jsonl` (or `~/.sheavly/logs/backend.jsonl` when there is no conversation) and, as a JSON line, to stderr, which a UI that started the backend may lose; the files are what lasts.
- The terminal app connects with `BACKEND_URL` and `BACKEND_TOKEN`, or starts its own backend.
- `npm run workbook -- list|show|step|diff` reads stored workbook runs without a model call, and `npm run replay` draws or summarizes a conversation's stored channels or a run's `channels.jsonl`, as above. `npm run demo` and `npm run workbook -- check` call a paid model: run them only on purpose.

## Debugging the dev tooling

- A hook message that names a skill or guide is routed by `.agents/skills/*/harness.json`; if a guide is missing, `npm run layout` says which.
- A stop-gate failure is recomputed from disk each round; the rounds are Cursor's `loop_limit` in `.cursor/hooks.json`.
- Per-chat hook state is `~/.cache/sheavly-harness/chats/<chat-id>.json`; deleting a corrupt one resets that chat's hints and recorded edits.

## Rules

- Never open or print `credentials.json` or `.env*` files, and never put the server token, anything under `permissions/` or a whole `MODEL_CALLS_FILE` into a chat or issue. Read stored conversations by field with `jq`, as above, not whole. Lint (`harness/no-credentials-file`, `harness/guard-env-read`) stops code and the file tools from reading them; nothing stops a shell `cat`, so this is a rule you follow, not one that is checked.
- Read stored data; don't edit it to "fix" a conversation. The `recovery/` material was made by hand.
- If you need a field this guide doesn't list, read the schema, then add it here.
