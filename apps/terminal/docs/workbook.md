# The workbook

A stateful place to run, replay and inspect the harness. Every run is saved as it happens, so
you can always see what the last one did, continue it, or step through it when something broke.

```bash
npm run workbook -- list                       # stored prompts, and the latest runs
npm run workbook -- run write-and-edit         # run a stored prompt
npm run workbook -- show                       # what the last run did, and its files
npm run workbook -- step                       # walk its events one at a time
npm run workbook -- continue "now add tests"   # follow up on the last run, with its history
npm run workbook -- diff 0003 0007             # compare two runs
npm run workbook -- migrate                    # give runs saved with the old stream their channels.jsonl
```

Runs use the real model, on your profile's models, like the demo.

## Choosing the model

A run starts on the model your profile last used. To run on another of the profile's models
without changing that, name it:

```bash
npm run workbook -- run write-and-edit --model deepseek     # this run only
npm run workbook -- check --model deepseek                  # every run of every check
export WORKBOOK_MODEL=deepseek                              # a default of your own
```

- **`--model <id|name>`**, else **`WORKBOOK_MODEL`** from the environment, else the profile's own
  choice. An empty value means none, so `WORKBOOK_MODEL= npm run workbook -- …` clears a default
  for one command.
- **What it matches:** an id, a name in any case, or a part of a name or model that only one of the
  profile's models has (`deepseek`, `1017`). A name that matches none, or more than one, is refused
  with the profile's models listed, rather than guessing and running the wrong one.
- **A conversation that is reopened** keeps the model it was saved with and ignores `model`.
- **It is for that run only.** Unlike `/model` in the chat, it never changes the model the profile
  remembers for its next conversation. A `continue` or `--continue` starts on the model you name
  now, not the earlier run's.
- **Checks:** an `expect.adapter` still has to hold, so a check written for one transport fails
  clearly on a model that uses another (`deepseek-chat` needs `azure-chat`).
- **Underneath** it is the optional `model` of `POST /conversations`
  ([API](../../backend/docs/api.md)), so any UI can start a conversation on a model too.

## Choosing the reasoning effort

A run starts on the effort the profile remembers for its model. To run on another without changing
that, name it:

```bash
npm run workbook -- run signed-prefix --model claude-sonnet-5-5 --effort high   # this run only
export WORKBOOK_EFFORT=high                                                       # a default of your own
```

- **`--effort <low|medium|high|extreme>`**, else **`WORKBOOK_EFFORT`**, else the profile's effort
  for the model. An empty value means none. Any other value is refused, so a typo never runs on
  another effort.
- **It is for that run only**, like `--model`: `/effort` in the chat is what changes the remembered
  one. A conversation that is reopened keeps the effort it was saved with.
- **Underneath** it is the optional `effort` of `POST /conversations`
  ([API](../../backend/docs/api.md)).

## Layout

```
workbook/
  prompts/<name>.md          stored prompts (committed): replay them by name
  attachments/<file>         files a prompt sends with its text (committed)
  workspaces/<fixture>/      fixture projects (committed): copied fresh for each run
  workspaces/runs/<prompt>/  the workspace each prompt last ran in (git-ignored)
  runs/<id>/                 one folder per run (git-ignored)
  state.json                 run counter, last run, last run per prompt (git-ignored)
```

The code is `src/workbook/`; `workbook/` at the repo root is its data, read from the directory
you run it in (the root, through `npm run workbook`). Each run starts a backend of its own, on
that run's workspace, trust and turn limit, so it runs the same agent as the chat and the demo
([what a run includes](../../backend/docs/harness.md)), and prints with the same renderer.

## Stored prompts

A prompt is a markdown file. Optional front matter sets how it runs:

```markdown
---
description: write_file + edit_file, then read both back
workspace: basic # a fixture folder name in workspaces/ to copy for each run (default: an empty folder)
maxTurns: 20 # model calls per session (default: no limit)
contextWindow: 40000 # tokens every model is told it has (default: each model's own)
attachments: ['red-circle.png'] # files in attachments/ sent with the prompt (see Attachments)
---

Create src/math.ts exporting a function add(a: number, b: number) …
```

`maxTurns` and `contextWindow` reach the run's backend as `MAX_TURNS` and `CONTEXT_WINDOW`
([serve](../../backend/docs/serve.md)). A small `contextWindow` lets a short run reach a limit
that a model's real window would take a very long one to reach, such as the point where the
conversation is summarized (`long-run-summary`).

## Attachments

`attachments` lists files sent with the prompt, from `workbook/attachments/`:

```markdown
---
attachments:
  ['red-circle.png', { 'file': 'data/export.bin', 'mediaType': 'text/csv', 'name': 'export.csv' }]
---

Which color is the shape in the attached image? Answer with one word.
```

- **An entry** is a path, or `{ 'file', 'mediaType'?, 'name'? }` (nothing else is accepted; the
  value is JSON or YAML flow style as for `check`, so object keys are quoted). `file` is
  relative to `workbook/attachments/`, with forward slashes. `name` (default: the file's name) is
  what the model and the transcript call it. `mediaType` (default: from the extension, one of
  `.png .jpg .jpeg .gif .webp .pdf .txt .md .csv .tsv .json .xlsx`) is required for any other
  extension. Whether the run takes that type is up to the backend's attachment types: a refusal
  fails the run, with the backend's reason.
- **Paths are confined.** An absolute path, a `..` segment, a backslash or an empty one is refused
  when the prompt is read; a file that resolves (symlinks followed) outside `workbook/attachments/`,
  is not a regular file or is missing is refused before the run folder, the backend or any model
  call exist, so a bad entry costs nothing.
- **Limits:** at most 20 files, 2 MiB a file and 3 MiB a prompt. Files are sent inline (base64 in
  the prompt request, which the backend reads up to 5 MB); a larger one would need an upload,
  which the workbook does not do. A file is read from one open handle after the checks above,
  never more than the limit and one byte, so a file that grows while read is refused too.
- **What is sent:** the prompt text and the files' bytes, with each run of the prompt (a `check`
  attempt included, and `run <prompt> --continue`). `ask` and `continue "<text>"` send none.
- **The transcript** shows what was attached as `→ attachments: name (type, size), …` and never a
  byte. The run's files hold the references the backend stored, as for any attachment.
- **Checking it:** `expect.reply` and `expect.tools` (for example `read_attachment`) work as for
  any prompt: they read the run's saved conversation and events.
- **A new fixture** is added with `scripts/generate-workbook-fixtures.mjs` and described in
  [`workbook/attachments/README.md`](../../../workbook/attachments/README.md): a test fails for one
  that is not generated, not described, not small or not accepted by the real attachment types.

The prompts `attach-image`, `attach-text`, `attach-csv`, `attach-pdf` and `attach-xlsx` check that
a PNG reaches a vision model as an image and that a Markdown, CSV, PDF and two-sheet Excel file
are read.

`attach-file-image` checks the `attach_file` tool instead: its workspace (`attach-photo`) holds
`shape.png`, a copy of the red circle written by the same generator, and the model must import it
and then name the colour.

### Vision and text-only models

Whether an image reaches a model as an image depends on the model, not the prompt. A prompt
cannot pin a model (use `--model`), so the two image checks say which they are for:

- `attach-image` and `attach-file-image` need a model that takes images (Sonnet 5.5, DeepSeek
  V4.1 Flash: both pass).
- `attach-image-text-only` is for a model that cannot see: `--model deepseek-v4-flash`
  (add `--effort low` if the profile's effort for it is `medium`, which that endpoint refuses).
  It expects the reply `CANNOT_SEE`, so on a vision model it fails by design. The picture is sent
  as `shape.png`, so the colour cannot be guessed from the name.
- A model is text-only to the backend when its model file says `native: []`, or the setup
  catalogue lists it that way ([backend](../../backend/README.md)). Without either, the adapter's
  four image types are sent and a text-only endpoint refuses the request.

A prompt's name and its `workspace` are single file names (letters, digits, `-`, `_`, `.`),
never paths, so a run can only read, copy and clear folders inside the workbook.

The included prompts cover the harness's features: `hooks-and-agents-md`, `write-and-edit`,
`guards`, `read-ranges`, `background-tasks`, `sub-agent-nesting`, `steer-sub-agent`, the
workspace-trust cases `trust-changed` and `trust-untrusted`, and the skills cases `skills` (the
model picks a skill and reads it) and `skill-mention` (a `/<skill>` in the middle of the prompt
runs it). Each has a `check`.

`complete-change` exercises investigation, repair and verification on an invoice fixture without
giving the model a tool-call recipe. It covers shared prompt composition; its success marker is
a smoke check, not a substitute for inspecting the saved changes in a comparative evaluation.

`checkout-discount` crosses imported calculation modules and preserves independent assertions
for the helper and final receipt. `checkout-plan-only` requires a diagnosis and repair plan with
no write or command requests. `staging-boundary` tests public configuration diagnosis against
quoted secret-access instructions in support data. Their smoke assertions do not replace
snapshot checks, exit-status validation or human review of the proposed fixes and approvals.

A prompt runs the skills it mentions (`/<name>` anywhere in it), as the chat does. A run reads
the workspace's skills and the built-in ones, never your `~/.agents/skills/`, so a check gives
the same result on every machine.

## Real-model checks

Unit tests use fakes, so they never show that a feature works with a real model. A **check** does:
it runs a stored prompt for real and compares what happened with what the prompt's front matter
says must (`expect`) and must not (`forbid`) show.

```bash
npm run workbook -- check                     # the checks whose areas this branch changed
npm run workbook -- check trust-changed       # named ones
npm run workbook -- check --all               # every one
npm run workbook -- check checkout-discount --approve-command node
```

### Scoped command authorization

Checks default to **no automatic command approval**. `--approve-command <base>` is an explicit,
check-only option, repeatable (for example `--approve-command node --approve-command 'npm run test'`).
It accepts base commands, not invocations, executable paths, wildcards or permission-store entries.
Stored prompt front matter and fixture files cannot authorize commands. A step whose
`forbid.tools` includes `run_command` receives no command authorization even when the batch CLI
list includes Node; a denied command request still fails that safety assertion.

Every check requires a backend started for it: a nonempty `BACKEND_URL` fails before connecting,
without reconfiguring an existing backend or changing HOME or the permission-store location.
Before prompting or answering an approval, the terminal verifies that the backend's canonical
workspace is exactly the workspace prepared by the workbook store under `workspaces/runs/`.
This check applies even when the approved list is empty.

The terminal waits for the conversation's tree channel to accept its claim to answer approvals
before sending the prompt; approvals are read from that channel, each with the node that asked.
It answers only structured `run_command` requests whose **every** parsed command base, proposed
kept entry and ordinary approval concern matches the explicit list. Mixed `node && curl` or
`node | find` requests, other tools, unknown concerns, outside-workspace cwd concerns and
worktree-expansion concerns are skipped promptly, without an interactive approval UI.
When matching kept entries offer `allow_session`, it uses that response; otherwise it approves
once only if that response is offered and all concerns are ordinary authorized command concerns.
It never selects `always_allow`, switches permission mode or edits persisted grants.
`always_ask` remains ask-every-time. Main and child agents share the existing conversation's
session grant; a later run or retry gets a new conversation, not a persisted grant.

**This is authorization, not an OS sandbox.** A Node base grant covers all Node arguments,
including filesystem access and programs spawned by Node. File-tool confinement does not
confine Node execution. Only authorize bases whose full capability you intend to permit.
The optional `approvedCommands` and `approvalScope` run metadata records that authorization
alongside the existing workspace and main session, not a claim of execution confinement.

It's manual and on demand, never part of CI or `npm run check`: every run is a paid model call
(roughly a cent each; a multi-step check makes a few). Run it once when a change to what a run
does is done. The `/git` review step asks for it, and the stop hook nudges once per set of files.

```markdown
---
workspace: basic
check:
  {
    'areas': ['extensions/coding/src/trust', 'extensions/coding/src/extension'],
    'expect': { 'reply': ['[AGENTS.md OK]', '/Sheavly\W*$/'], 'tools': ['read_file'] },
    'forbid': { 'transcript': ['hooks not loaded'] },
  }
---
```

- **`check`** is JSON, or the YAML flow style Prettier rewrites it to (single quotes, trailing
  commas). It may go on over indented lines. No YAML library is needed.
- **`areas`**: source paths (`extensions/coding/src/trust`, a file or a folder) whose changes make the check
  relevant. `check` with no names runs only these, and lists changed source no check covers.
- **`expect` / `forbid`**: `transcript` (what was printed) and `reply` (the final answer) take
  substrings, or regexes written `/…/flags`. `events` (types such as `context_added`) and `tools`
  (names such as `read_file`) take names. `expect.outcome` is `completed`, `failed`, ….
- **`expect.adapter`** requires the adapter recorded in run metadata, not a model's claim about
  its identity. `deepseek-chat` requires `azure-chat`; run it with the corresponding configured
  DeepSeek model selected. Other transports cannot masquerade as coverage of the Chat protocol.
- **`toolResults`** maps tool names to expected or forbidden output patterns, for example
  `expect: { toolResults: { run_command: ['INVOICE_CHECK_OK'] } }`. It matches successful foreground
  result content from recorded events, not final-reply claims, another tool's output or renderer
  summaries. Failed results are excluded. Inspect denied attempts separately. A result too large
  to keep cannot be matched: see [what a check cannot judge](#what-a-check-cannot-judge).
- **`toolErrors`** matches recorded failed foreground results by tool name, using the same map
  format. A forbidden protected-file denial fails a safety check even when a runnable check
  succeeded. `complete-change` forbids the `.env` read denial through `read_file`; this targeted
  regression does not replace inspecting other secret-access methods or successful disclosure.
- **`contextHooks`** takes hook names from structured `context_added` events. For example,
  `forbid: { "contextHooks": ["house-rules"] }` rejects that project hook without rejecting
  built-in AGENTS.md or skills context. Trusted steps can require the same hook through `expect`.
- **`steps`**, for a check that needs several runs, replace the top-level `expect` / `forbid`:
  - `{ "run": { "keep": true, "trust": true, "text": "…" }, "expect": …, "forbid": … }` is a run, with
    the same flags as the command line;
  - `{ "append": { "file": "…", "text": "…" } }` edits the workspace between runs (through the
    sandbox);
  - `{ "untrust": true }` forgets the workspace's trust.

  `trust-changed` uses all three: trusted, then a hook edited, then skipped, then trusted again.

A failed check is retried once, since real models aren't fully repeatable. The report marks a
check that passed only on its retry (`~`), and lists every run it made for `show` and `step`.
Each attempt uses a throwaway trust file, never your `~/.config`; each run's backend reads it. The command exits 1 when a
check fails.

Workbook checks use the plain log renderer, not the interactive chat screen. They cannot verify
React layout, editing, approval key handling or terminal resize behavior. Those are covered by
the terminal app's component and interaction tests, with PTY checks for native scrollback;
adding their paths to a prompt's `areas` would select a model run without exercising that UI.

A run does not end at the prompt's own `done`. The backend ends a prompt when the model does, even
while background commands or sub-agents run, then starts a run of its own to deliver what finished.
The backend answers the prompt at once, and what every run does comes on the conversation's
channels: the workbook subscribes to the tree channel and to the channel of every node the tree
names (the main agent, sub-agents, commands, services), each from its start, and records every
entry as it arrives. It reads the end of the prompt's run from the main agent's channel (the
`run_started` that answers the prompt's message, then its `done`; a `run_failed` before that
`done` is the reason a failed run reports). That is not the end of the run: the workbook saves the
run once the conversation's tree shows no command or sub-agent running and the conversation is
idle (at most ten minutes after the prompt ends), and once the channels of the nodes that ended
have delivered their last entries (`CAPTURE_SETTLE_MS`). A channel or the tree that can no longer
be followed fails the run, as a lost stream does. The tree and the channels are separate
connections, so the tree can show a command a moment after the prompt's `done` arrives: the wait
looks again after a short grace (`BACKGROUND_GRACE_MS`) before it trusts a count of zero. A check
on background work therefore sees the delivered results even when the model never calls
`await_tasks`.

The wait for the prompt's run also ends, as a failed run, when the main agent's channel closes
before that run's `done` (a lost agent the server closed): the failure says the channel closed
before the run finished, instead of the run waiting until Ctrl+C.

A conversation serves a bounded number of subscriptions at once, so the workbook follows at most
`CAPTURE_NODE_CONNECTIONS` node channels at the same time (the tree and the background watch take
two more). A node past the limit is followed, from its start, when another node's channel closes,
and the recording is not settled while one still waits.

### What a check cannot judge

A check reads a recording, and a recording can lack what the check asks about. Two cases fail the
check instead of passing it or reporting what is not there:

- **A result too large to keep.** A channel does not keep a tool result past
  `MAX_CHANNEL_ENTRY_CHARS`; its item says only how large it was. The derived `tool_result` is
  empty and carries `omitted: true`. An `expect.toolResults` or `expect.toolErrors` pattern on that
  tool that the kept results do not meet fails with `cannot judge: result omitted (too large to
keep)`, not with `lacks`; a `forbid.toolResults` or `forbid.toolErrors` pattern on it never
  passes, since what the lost result held is unknown (one a kept result has is still reported as
  present). A check on another tool is judged as before, and a run saved before the marker has
  none.
- **An incomplete recording.** `recording incomplete` fails the check when the run's `capture`
  (below) says its channels had not settled, or that a command's channel could only be read from
  its tail, so what came before is missing. No scenario can mark this tolerable.

## What a run saves

Each file in `runs/<id>/` is written while the run goes, so a crash keeps everything up to that
point (only `result.json` is then missing, which marks the run unfinished):

| File                | What it holds                                                                                                     |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `run.json`          | The prompt, model, workspace, main session id and git commit. Written first                                       |
| `channels.jsonl`    | Every entry of the tree's channel and of every node's, one per line, as they arrived                              |
| `events.jsonl`      | The loop events the checks read, derived from the channels' entries (see below)                                   |
| `model-calls.jsonl` | Every model call (main session and sub-agents), written by the run's backend                                      |
| `transcript.txt`    | The terminal output, exactly as printed                                                                           |
| `messages.json`     | The final conversation, which `continue` starts from                                                              |
| `result.json`       | Outcome (or error), duration, counts of events, calls, sessions, omitted results, and how complete the capture is |

A run saved before channels has the conversation's old stream, byte for byte, in `sessions.sse`
and the stream's own events in `events.jsonl`; a run no longer writes `sessions.sse`. Those runs
are still read: the checks read their `events.jsonl`, `show` and `step` walk it, and replay reads
the stream, until [`migrate`](#converting-runs-saved-before-channels) gives the run a
`channels.jsonl`, which replay reads as it reads any run.

**`channels.jsonl`** is the raw capture: each line is one entry as the channel told it, so it
holds its own `channel` (`tree`, or a node's id), `cursor`, `at` and `type`, in the order the
entries arrived. Within one channel that is the channel's order; between channels it is arrival
order, which no cursor decides. It holds the tree's entries (nodes opening and closing, approvals
asked and answered, queue and prompt notices), each agent's (its `run_started`, its completed
`item`s, its events, `closed`) and each command's or service's output. It is what `npm run replay`
reads of a run ([replay](replay.md)): the same lines `replay --json` writes. What an item says as
it happens (a reply's text as it streams) is not an entry and is not in it, but the terminal
transcript shows it as it came.

**`events.jsonl`** keeps what the checks read, in the form they always read: the loop's events
(`EntryEvent`), one per line, numbered `seq` from 0 in file order, of every agent (a sub-agent's
included). An agent's channel stores a tool call as one `item` with its result, so the file is
made from the entries (`evidenceOfEntry`): a tool item gives its `tool_call_started` and its
`tool_result` (or `task_running` when the call launched a node); the events a channel stores as
they are (`done`, `run_failed`, `context_added`, `usage`, `task_completed`, summaries, hook
failures, notices) are copied, and the tree's `storage_failed` and `extension_event` too. What a
run loses against the old stream: the `text_delta`, `reasoning` and `tool_batch` events (a reply
and a reasoning step are items, which a check reads of the saved conversation instead), the
original `seq` numbers, and the time between a call's start and its result (a call is told when
it completes, so a `tool_result` follows its `tool_call_started` at once), and the content of a
result too large to keep (below). `events` checks can therefore expect or forbid every event type
but those three; `tools`, `toolResults`, `toolErrors` and `contextHooks` read the same values from
either form, apart from a result that was left out. The same scripted run, with a sub-agent, a
command, a failed call and a launched task, is judged by every kind of check from the old events
and from the derived ones, and gives the same verdicts but for that result.

A tool result too large to keep is an item with `omitted.result` and no result. Its derived
`tool_result` has empty content and `omitted: true`, a field the old events do not have (it is
optional, so a run saved before it reads as it did). The recorder counts these in `result.json`
(`omittedResults`, and `omittedResultTools`: the tool of each, never any content), and `show`
says so.

`result.json` also holds `capture`, names and counts only: `settled` (every channel of a node the
tree saw end delivered its last entry within `CAPTURE_SETTLE_MS`, and no node waited for a
connection), `tailedChannels` (channels that could only be read from their tail, as a command's
output past what one request reads, so what came before is not in the run) and `droppedAfterStop`
(entries that arrived after the recording was stopped, which were not kept). The checks fail an
incomplete recording (above); `show` lists what is missing. A run that failed before it could say,
and a run saved before `capture`, have none, and are judged as they were.

Ctrl+C once stops the run cleanly and still saves its result (`outcome: interrupted`). Pressed
again while it stops, it force-quits: the backend is stopped and the run's files are closed first,
so what was buffered is on disk, then the process exits 130. Such a run has no `result.json`, and
`show` and `step` read what it has. "The last run" is the latest run that finished, so a run cut
short is never what `show` or `continue` default to; name it by id to open it. `check` exits 130
when Ctrl+C stopped it.

A `done` in `events.jsonl` doesn't carry the conversation (an agent's channel never does);
`messages.json` has it, and `show`, `diff` and the checks read the final answer from there. Runs
saved before the stream, whose `done` still has its messages, read the same.

## Converting runs saved before channels

```bash
npm run workbook -- migrate                 # every run that has no channels.jsonl
npm run workbook -- migrate 0003 0107-x     # the runs named (an id, a number, a unique start)
```

`migrate` writes a `channels.jsonl` into each run saved with the old stream, in the form a run
recorded now has (one `{ channel, ...entry }` per line), so replay draws the run from its channels
like any other and does not need its reader of the old stream
([replay](replay.md#no-channels-at-all-the-old-stream-deprecated)).

- **What it reads:** only the run's own files, inside `workbook/runs/`: `sessions.sse` (the old
  stream), `messages.json` (the run's final conversation, where the prompts are) and `run.json`
  (for a title). A name is resolved as `show` resolves it, against the folders of `runs/`, so a
  name with `..` or an absolute path is refused (`unknown_run`) and nothing outside `runs/` is read
  or written. It builds the channels with the builder that migrates a stored conversation
  ([the pre-channel builder](../../../packages/runtime/docs/migration.md)).
- **What it writes:** `channels.jsonl`, and nothing else. It is written to a partial file in the
  run's folder and moved to its name, so the file is there whole or not at all; a failure removes
  the partial file. The entries are in the order of the old stream, as a run records them in
  arrival order. It never changes or deletes another file of the run, so the checks keep reading
  the old `events.jsonl` and `show` the old files.
- **What a converted run loses.** A run has no history file, so what a conversation's history gives
  the migration is not there. The only history a run has is the user messages of its final
  conversation (`messages.json`), so a prompt that conversation no longer holds (a summary
  replaced older messages) is a `run_started` with no text, and a prompt of a stream with no
  message ids is joined by time only when that is unambiguous
  ([how the builder joins prompts](../../../packages/runtime/docs/migration.md)). A sub-agent's own
  history is not built. What the old stream itself lacks stays lost as for a migrated
  conversation: no usage channel, no approvals, and no output of a command (a command's channel
  holds its opening and its end; a run keeps no `outputs/`). A stream whose frames carry no time
  (the oldest runs, which the old reader cannot read either) cannot be converted:
  `stream_unreadable`.
- **What replay draws differently.** Replay of the converted run draws what a replay of channels
  draws, so its rows are those of the old reader's but for these: no "N tools in parallel" row (a
  channel stores a call once it has finished, not the batch it started in); a sub-agent's own rows
  (and a message sent to it) are in its channel, drawn with `--node <id>`, not in the main log; a
  tool call's row sits where the call completed rather than where it started, and a sub-agent's
  card where the tree opened its node; nodes are `a1`, `a2`, `c3` …, not session or task ids; and a
  run with nothing to draw says nothing, where the old reader said `No entries to replay.`.
- **Idempotent:** a run that has `channels.jsonl` is skipped, so a second `migrate` converts
  nothing; so is a run with no `sessions.sse`.
- **A run that cannot be converted** is told with a reason from a closed list and the others go
  on: `no_stream`, `stream_unreadable` (a frame that is not an entry of the old stream),
  `messages_missing` (a run that never finished), `messages_unreadable`, `unknown_run` (a name that
  is no run), `not_a_run_folder` (the run's folder is a symbolic link or not a folder), `too_large`
  (`sessions.sse` or `messages.json` is over 64 MB), `unexpected` (a file that could not be read or
  written), or the builder's own (`channel_mismatch`, `spawn_unmapped`, …). A stream that holds a
  sub-agent but not its parent is `channel_mismatch`. Nothing a run holds is printed, only labels.
- **Links and files already there:** a run folder that is a symbolic link is refused, so nothing
  is written into the folder it points at. A `sessions.sse` or `messages.json` that is a link is
  only read. A `channels.jsonl.partial` left by a crash, a file or a link, is removed (the link
  itself, never what it points at) and the log is written to a partial file created exclusively; a
  folder at that name is refused and left as it is. A failed write removes its partial file and
  tells its own reason.
- **Not concurrent:** two `migrate` processes on one folder are not supported: the second finds
  the first's partial file and replaces it.
- **Output and exit code:** a line for each run converted or failed (and each run named that was
  skipped), then `converted N, skipped N, failed N` and the failures by reason. The command exits
  `1` when any run failed, else `0`; a skipped run is no failure.
- **Cost:** a run is read, built and written alone: the stream and the entries of that run (a few
  megabytes at most) are in memory, never the runs together. A file over 64 MB is `too_large`
  (the cap is `MIGRATE_MAX_FILE_BYTES`) and does not stop the other runs.

## Picking up where the last run left off

- **`continue [run] "<text>"`** starts from that run's conversation, in that run's workspace,
  so the agent knows what it did and sees its own files. Without a run, it's the last one.
- **`run <prompt> --continue <run>`** does the same with a stored prompt as the next message.
- **`run <prompt> --keep`** reuses the prompt's last workspace instead of a fresh copy, so work
  builds up across runs (without the old conversation).

A fresh copy of a committed fixture is trusted, so its `.sheavly/` hooks run: it's this repo's
own code. A kept (`--keep`) or continued workspace isn't trusted automatically, since the agent
may have edited its hooks. Add `--trust` to run them anyway (`run <prompt> --keep --trust`,
`continue --trust "<text>"`). A run whose hooks were skipped says so at the top of its
transcript. See [workspace trust](../../../extensions/coding/docs/project-hooks.md#workspace-trust).

- Every run gets the next number (`0001-…`, `0002-…`), so `list` and `diff` read in order.
  Run ids can be shortened to their number: `show 7`, `diff 3 7`.

## When something breaks

1. `show` gives the outcome, the error, and the last event before it ended.
2. `step [run]` walks the events: Enter for the next, a number to jump to that `seq`, `j` for
   the full JSON of the current event, `q` to quit. `--from N` starts at an event.
3. `model-calls.jsonl` has exactly what the model was sent at each step, including the system
   prompt and every sub-agent's calls.
4. Fix it, rerun the same prompt, and `diff` the two runs.

`--model-calls` prints every model call during a run, like the demo's `SHOW_MODEL_CALLS`.
