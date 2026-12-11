# Sub-agents

The `start_agent`, `report_status` and `control` tools. The session tree, inboxes and the event stream they build on are in [@sheavly/runtime](../../runtime/docs/sessions.md).

## Sub-agents

`createSubAgentTool(options)` (`@sheavly/tools/sub-agent/`) is the `start_agent` tool: it starts a
sub-agent on one task, `{ title, task, attachments?, model? }`.

- **The model, by name.** `options.models` (`SubAgentModels`: the `names` it can choose and a
  `select(name)` that answers the provider and the model and effort to pin) lets the parent pass
  `model`, for example an Opus session starting a sub-agent on `Sonnet 5.5`. The sub-agent runs on
  that model and records it like any selected model, so a restored one is woken on the same model;
  the model the user has active does not change. Without `model` it runs on the parent's model
  (`selectProvider`). A name `select` does not answer, or any `model` when the app gave no
  `models`, refuses the call before a session exists (`invalid_input`), naming the names on offer.
  The `model` input's text lists the names the app gave, and the input is trimmed and at most
  `MAX_MODEL_NAME_CHARS` (80) characters, the most a listing shows. An app offers only names that
  `offerableModelName` accepts (not blank, not longer, and unchanged when printed as one escaped
  line), so every name listed is one the model can send back. Descendants keep `options.models`, so a
  nested `start_agent` can choose too, and a nested sub-agent started without `model` stays on the
  model of the one that started it.
- **Restricting the models.** `restrictModels({ models, allowed })` (`sub-agent.utils`) narrows
  `SubAgentModels` to the names in `allowed`, matched by `modelNameKey` (ignoring case and outer
  whitespace; a name no model has is ignored). The result lists and selects only those names and
  has `allows(modelId)`, which `start_agent` also asks: a call with no `model` is refused
  (`forbidden`, naming the allowed models) when the parent's own model is not allowed, or has no
  recorded model to judge; a call is refused with "no model is allowed" when none is; and a
  restored sub-agent whose stored model is not allowed is not run when messaged
  (`restoredModelNotAllowedPrompt`, nothing starts). An empty `allowed` narrows nothing, and a list
  with no `models` to name allows nothing, so a restriction never lets a start through unchecked.

- **A background task.** The sub-agent runs as a task of kind `agent` (finite work, named apart so
  a UI can count it separately from commands and services) in the parent's `TaskRegistry`, so the
  parent sees it with `nodes` and `inspect`, stops it with `control` (action `cancel`, by the id of its
  node, which `start_agent` answers with: `(node cN, depth D)`; its session ends as
  `interrupted`), and is told its report when it finishes. Its task requires completion:
  the parent prompt stays alive and resumes automatically with the report. No user message or
  status polling is needed. The child's run also waits for its finite tasks by default; persistent
  commands are started with `start_service` and can outlive a prompt. Interrupting the
  parent's run cancels its background work, including unfinished sub-agents.
- **Three levels, hard cap.** Main session → sub-agent → sub-agent (`MAX_SESSION_DEPTH = 3`).
  Below the cap a sub-agent gets `start_agent` too; at depth 3 it doesn't, and the registry
  refuses a fourth level regardless.
- **The parent chooses.** `options.tools` and `options.hooks` are what sub-agents get, and none of
  those tools may share a name with one the sub-agent adds: `report_status` always, `await_tasks`
  and `control` when it can nest or `withTaskTools` is set, and
  `start_agent` below the depth cap. A clash fails the sub-agent's run with a
  `DuplicateToolError` before its first model call, and the parent is told the task failed. The parent's own hooks are not inherited unless
  listed. Each sub-agent runs its own `sessionStart`.
  `options.baseInstructions` supplies shared guidance before the child role;
  `options.instructions` adds child extras after it. Outer whitespace is trimmed, blank sections
  are skipped, and sections are joined with one blank line. The same
  composition is passed to descendants. Neither option implicitly copies parent history or
  conversation overrides. The backend supplies its shared generic and coding text explicitly.
- **Tools that start background tasks.** A tool such as `run_command` goes in `options.tools`
  like any other, built on the run's one `TaskRegistry`, shared by every session, so task ids are
  unique across them; set `options.withTaskTools` so sub-agents get `await_tasks` and `control` at
  the depth cap too. What a sub-agent starts is owned by its session: `await_tasks` and
  `control` see only that, a foreign node id reads as unknown, and its background commands stop
  when it ends (`cancelSession`), leaving its parent's and siblings' running. A sub-agent
  below the cap has those tools anyway; `withTaskTools` is read when each sub-agent starts.
- **Approvals.** A sub-agent's tools ask the user through the same approval registry as the main
  session; the request carries the sub-agent's `sessionId`. A UI names the asker from the tree's
  node: see `watchTreeApprovals` in [@sheavly/client](../../client/docs/design.md).
- **Its own context.** A sub-agent sees only its task, not the parent's conversation, and the
  files the parent names. `attachments` is a list of references (at most as many as a message
  holds) of files of the conversation: the parent reads each as the `attachment=<id>` beside a
  file it was shown. They are looked up through `options.attachments` (an `AttachmentReader`,
  `describe`) before any child exists, so the record comes from the store and never from the
  caller, and they ride on the sub-agent's first message; its own model decides how each is shown
  (an image as an image if it takes images, else the placeholder), as for any message. A repeated
  reference is handed once. A reference that is not one of the conversation's files (unknown,
  malformed or another conversation's: the reader does not tell them apart), a file that cannot be
  read right now, and a run with no `options.attachments` each refuse the whole call with a
  message that says what to do, and start nothing. `options.attachments` is passed on to the
  sub-agents it starts, so a nested one can hand files down.
- **Scopes.** The tool reaches the run through `options.scopes` (`SubAgentScopes`): `children`
  (a `ChildSessionScope`: `startChild`, `setModel`, `send`, `report`, `onUpdate`, `runChild`,
  `close`), `tasks` (a `TaskStarter`, so work still starts through `startWork`), `nodeControl`
  (a `NodeControl`: what `await_tasks` and `control` act through, `cancel`, `interrupt` and
  `group` by node id), `sessions` (a
  lookup) and `nodes` (the node tree, so `control` resolves a node id). They are the structural types of
  `@sheavly/runtime/sessions/session-scope.types`, `tasks/task-scope.types` and
  `nodes/node-control.types`, so the tool
  holds no registry, and `runChild` owns the plumbing into the loop: it keeps the history before
  and after the run and stops the child's own tasks when it ends. The tool passes `onRunEnd` to
  stop listening to the child first, so what cancelling those tasks produces never reaches the
  task's output. Tools can't import the loop, so
  the loop's `runSession` is never an option: whoever builds the scopes (the host's
  `child-sessions` service) holds it. A test below `host` builds scopes straight over its
  registries with `registryScopes` (`@sheavly/tools/testing/registry-scopes.fake`).
- `start_agent`, `report_status` and `control` only work inside a session: called without
  one (`context.session` unset), they fail with a `ToolCallError` (`reason: 'unavailable'`).

## Controlling a node

`control({ id, action, text? })` (`@sheavly/tools/control/`) messages, interrupts, cancels and
closes a node. `id` is a node id (`c3`, `a2`), not a session or task id: `start_agent` answers
`(node cN, depth D)` and the agent finds others with `nodes`. A released sub-agent has no node, so
it answers as for a node that was never there ("No node X below you: it does not exist, belongs
to another agent, or was released"). One a host closed on its own to keep within a limit (the cap
on idle sub-agents an agent keeps, the idle time or the limit on nodes in the conversation) is
answered, to the agent that started it and its ancestors, with one fixed sentence for that
reason: it was closed to stay within that limit, its history can still be searched with
`search_history` (a closed sub-agent is released, and a search without a `session` covers released
sessions under the caller, each hit naming the session id) and `start_agent` starts a new
sub-agent for more work. The sentence holds no title and no text a model wrote; any other caller
gets the generic answer. Only `control` and `inspect` say it: `await_tasks` answers a node id it
no longer holds with the generic unknown-node answer. When a sub-agent finishes, its
`agent-report` notice names the node (`nodeId`), so the model can pass that id to `control`; the
task id never reaches the model.

- `cancel` stops the running work of a command, a service or a sub-agent by the id of its node.
  It is silent for the agent that asks, waits until the work has exited, and only the agent that
  started it (the owner of its task) may.
- `message` gives a running sub-agent a message it sees at its next step. An idle one started by
  the caller runs again with the message as its prompt, on its history, as a new task on the same
  node. From above the starter it queues in the inbox.
- `interrupt` stops a running sub-agent's current run and gives a correction (`text`) as the
  prompt of its next run, keeping its history. Only the starter. The runtime tells it from a
  cancel by the abort reason (`TASK_INTERRUPT_REASON`), and the host keeps the node idle after it.
- `close` lets an idle sub-agent go: it ends it and its idle descendants as completed and
  releases their sessions. Refused while it runs or while a report is owed. Only the starter.

## Continuing an idle sub-agent

A sub-agent whose run completed, or was interrupted for a correction, stays idle (the host's
`runChildLoop` asks the loop to keep the session), so its delivery does not release it; one whose
run failed, hit a limit or was plainly cancelled ends. `control` with `message` from the session
that started it is
then the prompt of its next run: `start_agent` starts every run through one launcher
(`launcherFor`, `sub-agent-launch.helper.ts`) that keeps the history of the runs so far and
starts each as a task of its own on the same session and node, so each has its own report and
`agent-report` notice and can be grouped with `await_tasks`. The launcher is remembered in an
`AgentResumes` (`createAgentResumes`), which the extension gives to both tools; without one an idle
sub-agent cannot be continued and `control` says so. The answer says which happened: sent to
a working sub-agent (steered, as before), sent to an idle one by a session above its starter (it
waits in the inbox and only the starter starts the run), or continuing it. A message while the last
report has not reached the sender is refused, since two runs would share one node, and one to a
closed or released sub-agent is refused as released. The history is kept in memory for the life of
the process.

### After a reopen

A reopened conversation brings its idle sub-agents back under their node ids, and the agents
extension takes them over (`ChildSessionScope.adoptRestored`) and gives each an entry in the same
`AgentResumes` (`rememberRestored`, `sub-agent-restore-run.helper.ts`; the extension injects the
toolset builders `toolsFor` and `createSubAgentTool` as `toolsOf`, because a package's helper may
not import a tool under `harness/imports`). Nothing is built until the first
message: `ResumableAgent.start` is then asynchronous (`continueIdleAgent`, `messageNode` and
`interruptNode` await it). It reads the sub-agent's stored history, already repaired when the
conversation was reopened, as the session that started it (`readHistoryVia`, over the history
service), selects the model and effort the session was stored on (`selectProvider(pin)`, never the
parent's current model), builds the tools it gets now, and starts a launcher seeded with that
history, so the message is its next prompt and the node is the same. It refuses, before any task
starts, with a `ToolCallError` (`unavailable`) whose text names the facts and the one next step
(start a new sub-agent) and never falls back: when the pinned model is no longer available
(`restoredModelGonePrompt`; also when the selector throws, whose message is not repeated), when the
models are restricted and the pinned model is not allowed now (`restoredModelNotAllowedPrompt`: the
selector is not asked), when no model was stored for it (`restoredModelUnknownPrompt`: it is never run on the active model), when a
tool its stored history called is no longer available (`restoredToolsGonePrompt`, naming the tools;
a call the loop answered as an unknown tool is a name the model made up and is ignored; a tool it
had but never called is not detected, since the tool list is not stored), or when its stored
history cannot be read (`restoredHistoryGonePrompt`: the store's own text, which may name a path,
is not repeated). The tool check reads the tools and hooks shared now at every message, so one
shared later is seen and one revoked blocks the next message; the provider and history are fixed at
the first. A refused message leaves the sub-agent idle, and the next message tries again. The
texts are in `sub-agent-restore.prompt.ts`.

Starting is serialized per sub-agent: a message that comes while the first is still reading the
history is refused (`restoredAlreadyStartingPrompt`), since the first's run goes ahead. Because a
start can wait, `continueIdleAgent` hands the launcher a `beforeLaunch` check (idle, and no task of
the sub-agent), which runs synchronously right before the task starts, for a restored and a
`start_agent` sub-agent alike, and refuses with `startedMeanwhilePrompt` when it no longer holds.

## Keeping a sub-agent's history

`options.keepHistory({ session, messages })` is how the app records a sub-agent's history. It is
called with the history so far, whole, before the run (so a crash does not lose the task) and again
when the run ends, whatever the reason, and is passed on to the sub-agents it starts. The tool
stores nothing itself; the receiver appends only what is new. The backend sends it to the
conversation's per-session history log.

## Searching the history

`createHistoryTools({ history })` (`@sheavly/tools/history/`) gives the agent
`search_history` and `read_history_entry`: the way back to original entries a summary replaced,
across the calling session and every session under it. A search is bounded (default 10, at most 25) and
paginated by a cursor; each result carries its session and entry number, and `read_history_entry`
returns one entry whole (cut with a note when very long). Everything retrieved is recorded data:
excerpts have tag characters swapped and a read is fenced and framed as data, never as an
instruction.

The tools read through the `history` run service (grant `history:read`), always as the calling
session, not through a callback the app hands each tool. The service is granted per extension and
scoped to a subtree: a session reads its own history and that of every session started under it,
released ones included, and nothing above or beside it. So a sub-agent that has the tools sees only
itself and what it started, while the main agent sees everything under it. `inspect`'s `activity`
section reads the same service. The app supplies the logs as `historyAccess`; without it the tools
are not offered, and a call outside a session is refused like the other task tools.

## Reports

What a sub-agent reports is its final answer, and the parent gets it whole, with no size limit.
`finalReply` takes the unbroken run of assistant messages that ends its last reply and joins them
in order with nothing between, because after an output-limit cut the continuation resumes
mid-text. What it said before its last tool call is work in progress and is left out, and so are
the `[status]` and `[message]` lines. A sub-agent that wrote no text gives a placeholder, so the
parent never gets a blank result.

`runChild` returns it as the task's `report`. The task registry keeps it outside the output
preview and outside `TaskInfo`, so the process-output limits never touch it, no event carries it
as part of the task, and the parent's notice shows it whole. The bounded preview still holds the
status lines and the end of the report for a UI card. Ordinary background commands keep their
bounded output. The `start_agent` description says the report arrives whole.

## Status reporting

Every sub-agent gets `report_status({ status })`, and its instructions tell it to call it
before it starts and at each new step: "reading files, reading core package", then "editing
core package", then "updating ESLint rules". It's the sub-agent saying what it does, not the
harness watching its tool calls.

Each report updates the session in the registry, which tells its listeners
(`sessions.subscribe`) and adds a `[status] …` line to the task's output for the parent, which reads
it through `inspect` and a finished sub-agent's notice. A status is written by a model or by an
extension, so the line is one escaped line (`escapedLine`): no tag, no line break, no control
character. A steering message sent to the sub-agent is copied the same way as a `[message] …` line
with its tags escaped and its line breaks kept. `control` prints the target's title as one
escaped line as well.
