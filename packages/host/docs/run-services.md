# Scoped run services

`runServices({ harness, outputs, runSession })` (`run-services/run-services.helper.ts`) returns the
services every extension of a run can read without a `dependsOn`. The keys are defined in
`@sheavly/extension/run-services/run-services.utils`, not here: the host implements them, and a
test pins that it supplies every key the extension package defines under its exact name. Most are built **per extension** by a factory
(`hostServiceFor`, `@sheavly/extension`): the host calls it once, the first time an extension that
declared the service reads it, with the extension's name and sealed manifest. Each method of the
value it returns checks a **grant**, a `<noun>:<verb>` string in the extension's `sheavly.json`
`grants` list, and throws an `ExtensionUndeclaredError` naming the extension and the grant when it
is missing. The host reads `manifest.grants` once, when the service is built.

The types the services carry (the scope views, `ApprovalRequester`, `SystemPromptView`) are stated
in `@sheavly/extension/run-services/run-services.types`; the classes that implement them are the
`*.service.ts` files of `run-services/`. `ScopeDeactivatedError` is defined in
`@sheavly/extension/errors/scopes.errors`. The scope errors that stay in the host
(`errors/scopes.errors.ts`) are `ScopeArgumentError`, `ApprovalToolNotContributedError` and
`ChildRunningError`. `RunLoop`, the loop's runner type, is host-only.

**A grant limits what a service does for an extension; it is not a sandbox.** An extension is Node
code. It can use `fs`, `child_process` and `fetch` without declaring them, and a grant is only as
strong as the service behind it. Nothing reads `origin`: a built-in extension gets exactly what its
manifest declares, like a third-party one.

## The services

| Key (`run-services.utils`) | Name               | Grant (checked by)                                                                                                                                                                                                                                     | What it leaves out                                                                                                                                                                                                         |
| -------------------------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SESSION_INFO`             | `session-info`     | `session:read`: `get`, `list`, `isReleased`, `releasedStarts`, `onLifecycle`                                                                                                                                                                           | message content, inboxes, every write, the registry                                                                                                                                                                        |
| `CHILD_SESSIONS`           | `child-sessions`   | `sub-agent:create`: `startChild`, `setModel`, `runChild`, `adoptRestored`; `sub-agent:message`: `send`; `sub-agent:observe`: `onUpdate`; `sub-agent:report`: `report`                                                                                  | `publish*`, `end`, `idle`, `resume`, `release*`, `subscribe`, `subscribeRun`, notices, inboxes, `'user'` as a sender, any session it did not start                                                                         |
| `BACKGROUND_TASKS`         | `background-tasks` | `task:start`: `start`, `setNode`; `task:read`: `get`, `report`, `list`, `observe`, `nodeOf`; `task:cancel`: `cancel`, `group`                                                                                                                          | other extensions' tasks, `cancelAll`, `cancelSession`, deliveries, `release*`                                                                                                                                              |
| `NODE_CONTROL`             | `node-control`     | `node:control`: `cancel`, `interrupt`, `group`, each by node id                                                                                                                                                                                        | `start`, `cancelAll`, `cancelSession`, deliveries, `release*`, task ids; every call needs a `sessionId`                                                                                                                    |
| `NODES`                    | `nodes`            | `node:read`: `list`, `subtree`, `get`, `closedReason`, each for the `sessionId` it is given: that session's node and everything under it, at any depth                                                                                                 | the registries, `release`, every write; another branch's node, a released one and one that never was read alike, as nothing; every call needs a `sessionId`                                                                |
| `HISTORY`                  | `history`          | `history:read`: `sessions`, `log`, each for the `sessionId` it is given: that session and every session under it, at any depth, released ones included; `log` is read only (`read`)                                                                    | writes, the registries; a session of another branch, an ancestor and one that never was read alike, as nothing; every call needs a `sessionId`; reads as not provided (`find` answers undefined) without a `historyAccess` |
| `OUTPUT_READER`            | `output-reader`    | `output:read`: `log`, `read`, `search`                                                                                                                                                                                                                 | `create`; absent when the app has no output store                                                                                                                                                                          |
| `OUTPUT_CAPTURE`           | `output-capture`   | `output:capture`: `create`                                                                                                                                                                                                                             | reading; absent when the app has no output store                                                                                                                                                                           |
| `ATTACHMENTS`              | `attachments`      | `attachment:read`: `readText` (a window of the text form of one file of this conversation, through the core's presentation code), `describe` (the store's record of one file, so a message can carry it), `takes` (whether the run takes a media type) | bytes, the store, `put`, `delete`, any other conversation's file (`not_found`); absent when the app gives no `attachmentAccess`                                                                                            |
| `MODEL`                    | `model`            | `model:call`: `stream` (`contextWindow` and `native` are forwarded live)                                                                                                                                                                               | nothing else a provider has                                                                                                                                                                                                |
| `APPROVALS`                | `approvals`        | `approval:request`: `request` and the read-only `canAsk`; `approval:as-tool`: `tool` may name a tool the extension contributes; `approval:keep`: `options` and `keeps`                                                                                 | `respond`, `subscribe`, `observe`, `pending`, `screen`                                                                                                                                                                     |
| `INSTRUCTIONS`             | `instructions`     | none: a read-only `{ text }` view, composed at each read                                                                                                                                                                                               |                                                                                                                                                                                                                            |
| `MAIN_SESSION`             | `main-session`     | none: a constant                                                                                                                                                                                                                                       |                                                                                                                                                                                                                            |

`BACKGROUND_TASKS.start` also starts a node of an extension's own kind when the work names
`nodeKind`: the scope checks the name against the node kinds the host recorded for that extension
(with a work kind of the same name, which gives the completion) and throws
`NodeKindNotContributedError` for any other, before a node or task exists. It needs `task:start`
only; reading and cancelling such a node is `task:read` and `task:cancel` over the tasks the scope
started, and it has no output (`output:read` is for commands). The node starts with the version and
cursor the host recorded for the kind (a `nodeShape` the caller passes is dropped).
`nodeOf(taskId)` (`task:read`) names the node of an owned task, and `setNode({ node, title, status,
data, text })` (`task:start`) sets what it shows: a node the scope did not start, an unknown id and
a value that is no node id are one and the same `NodeError` (`unknown_node`); a title or status
that is not one line within the cap is a `NodeFieldInvalidError`; `data` and `text` are checked as
an emit's are (`ExtensionEmitError`, paths and never values); every field is checked before one is
set, and each field of the call is read once. A change whose title, status, `data` and `text`
would not fit one tree entry, and a `data` or `text` for a node whose kind the extension no longer
contributes, are a `NodeFieldInvalidError` and set nothing. A change that alters something counts
against the node's quota and the extension's lifetime budget as one entry plus its bytes
(`NodeError`, `entry_quota`, before anything is set); one that alters nothing is free. Entries on the node's channel are not a scope method:
`context.emit.entry` writes them, held to the manifest's `emits.entries`, through the app's emit
sink, which refuses a node that is not of the emitting extension's namespace. See
[node kinds](../../extension/docs/node-kinds.md#starting-a-node).

An extension may only hold a grant of a service it reads (`services.requires` or `optional`): a
grant of an unread service, or one no service defines (a typo), fails its activation, as does any
other manifest mismatch.

`INSTRUCTIONS.text` is read at use, never cached: the extensions' contributions appear only after
every extension has activated, so during any extension's `activate` it is the base plus the app's
own instructions, and a read made later (such as the agents extension's read when it starts a
sub-agent) sees them.

## How the scopes hold together

- **Ownership.** `CHILD_SESSIONS` and `BACKGROUND_TASKS` remember the ids of what the extension
  started in a private set, so two extensions with the same grants own different things, and an
  id that is not yours behaves as an unknown one (a `SessionError` `unknown_session`, an
  `undefined` task, a `TaskError` `unknown_task` for a group). `NODE_CONTROL` owns nothing: the
  `sessionId` of each call is its scope, because the tools act on the work of every node of the
  calling session whatever started it. That `sessionId` is required, since the task registry reads an absent
  one as every task of the run. `SESSION_INFO` is not scoped to what you started, and holds no
  message content; the stored histories are read through `HISTORY`, which is scoped to the calling
  session's subtree.
- **Sub-agents.** `startChild` needs a parent that is the main session or a child the extension
  owns. `send` comes from the main session or an owned child; the registry's ancestor rule still
  applies. `onUpdate` delivers an update only when its session is owned at that moment, so the
  update that announces a child's start, sent while it is being started, is not heard. A
  message to a session the extension did not start reads as `Unknown session`, whoever started it.
  `adoptRestored` (`sub-agent:create`) takes over the idle sub-agents a reopened conversation went
  on with: parents first, only those whose parent is the main session or an owned child, no more
  than `MAX_SCOPE_CHILDREN`, as frozen copies. Restored children are adopted by the first
  extension with `sub-agent:create` that asks. The scope claims only what it adopts
  (`SessionRegistry.takeRestoredAgents(accept)`): what it did not (a parent it does not own, past
  the bound) stays claimable by a later call, and a second finds only that. Afterwards they are
  owned like children it started. An extension without `history:read` does not call it, so nothing
  is claimed and nothing dropped.
- **Frozen copies.** The scope keeps its own frozen record of each child and returns a different
  frozen copy, so changing the returned ref (to name another session, say) throws and cannot
  redirect `runChild`, which builds what the loop receives from the scope's record. The
  `main-session` service is a frozen copy of the harness's own object, and the scope objects are
  frozen too. The `SessionInfo` and `TaskInfo` the services return are detached copies of the
  registry's state, so changing one changes nothing in the run; they are not frozen.
- **`attachments`.** `runServices` takes an `attachmentAccess` (`{ store, types }`, the type in
  `run-services.types`): the conversation's own store and a function for the run's types, which an
  app knows only once its extensions have activated, after the services exist (a call before that
  throws). It is separate from `attachments` (the loop's `RunAttachments` for child runs). The
  scope reads through the core's `readAttachmentText`, the code a message's file text is made with,
  so the time limits, the cap, the cleaning and the neutralization are the same; it gives text
  only, and an unknown, malformed or another conversation's reference is `not_found` with nothing
  else said. The grant is `attachment:read` for both methods, and `takes` tells which media types
  the run's types take (what a tool may offer, never what is stored).
- **`runChild`.** It owns the call into the loop. `runServices` is given the loop's `runSession`
  and the scope builds `{ registry, ref: child }`, passes the run's full session and task
  registries to it, keeps the history as `keepHistory` is told, says on the child's node channel
  what it was asked before the loop runs (a `run_started` for the seed's last message, when it is
  a user message with an id; a record only, the model is sent the history), and cancels the child's own tasks
  (`cancelSession`) when the run ends, however it ends. The extension never holds a registry, the
  loop or a `RunSession`. `runServices` may also be given the run's `attachments` (`{ types, store }`):
  the scope passes it to every child run, so a sub-agent shares its parent's store and types, and
  no extension holds it. An app that wants files in its conversations builds `RunAttachments` per
  conversation (the harness's `AttachmentTypes` and `conversationStore.attachments(id)`, as the
  backend does in `harnessConversation`), gives it to `createConversation` and returns it as
  `LiveConversation.attachments`, which is what the host stores a prompt's files with. It refuses a child that is not owned, that has ended, or whose run has
  not returned yet (`ChildRunningError`; the flag clears however the run ends). `onRunEnd` is
  called when the loop has returned, before the cancel, so a caller can stop listening first; the
  cancel runs even if `onRunEnd` throws, and when the run and `onRunEnd` both fail, the run's
  error is the one thrown.
- **Tasks.** `start` needs the `sessionId` of an open session of the run (an ended or unknown one is
  refused) and starts through `startWork`. A task is owned by the id its own `start` returned:
  what the registry announces during the call is held until then, so a task another scope starts
  meanwhile is never claimed. Events reach `observe` in the order heard, through a queue: an
  observer that throws never stops `start`, the other observers or the events after it (its error
  is rethrown on its own, as a registry listener's is), and what a nested `start` announces is
  delivered after the events already queued.
- **Skipped extensions.** The scope of a service is built when the host checks that an extension's
  required services are readable, so one is also built for an extension that is then skipped
  (untrusted, dependency, service); the host disarms it then, like any other stop.
- **Approvals.** By default the scope builds the request from `callId`, `sessionId`, `command`,
  `concerns` and `signal` only: `tool` is `extension:<name>`, the `command` the user reads is
  prefixed with `[<name>]`, only the default options are offered (no `always_allow`, no
  `allow_session`) and there is no `keeps`, so an answer applies once and never becomes an allow
  rule. Two more grants widen that, checked only when their field is used; a request that uses a
  field without its grant is refused with `ExtensionUndeclaredError` naming the grant, never
  silently narrowed. `approval:as-tool` lets `tool` name a tool the extension contributes: the
  host records the names it contributed once it has checked them against the manifest after
  `activate` returned, and `tool` must be one of them by exact name (else
  `ApprovalToolNotContributedError`). A request made during `activate`, or after the extension is
  stopped, is refused too. Contributed names are unique across a run (a collision fails the
  run), so no other extension can be attributed as that tool; a name that is only declared in
  the manifest gets nothing. The `command` is then not prefixed. `approval:keep` lets `options`
  (a non-empty subset of the protocol's options) and `keeps` through: `keeps` are allow entries
  parsed with the protocol's schema, at most 20 of at most 500 characters (`ScopeArgumentError`
  otherwise; `keepsFit`, `@sheavly/extension/approval/approval-keeps.utils` (the limits are defined there too), says whether entries fit, so a caller can
  leave them out instead of failing; coding does, and offers only approve, skip and
  skip_with_message when its proposed entries do not fit). `always_allow` and `allow_session` need
  a non-empty `keeps`, and the registry refuses an answer outside `options`. The host passes
  `options` and `keeps` through, bounds them and checks that the answer is one of the offered
  options; whether and how an entry is kept is the requesting extension's own code (coding
  persists the entries through its permissions after the answer). `keeps` are shown to the user
  in the prompt. `concerns` is rebuilt as `{ argument, reason }` strings: a non-array is none, an
  entry without two string fields is dropped (nothing becomes the text `undefined`), and at most 50
  are kept, each string at most 1000 characters, with nothing cut silently: a longer string ends
  with `…` (counted in the cap), and over 50 concerns the first 49 are kept and one last concern
  `{ argument: '+N more', reason: 'not shown here: the request had M concerns' }` says how many are
  not shown; at or under the cap they pass through as given. `command` is not bounded here. The `[<name>]` prefix is a
  label, not an unforgeable attribution: the caller's text follows it and may contain newlines
  (a terminal shows control characters as literals), so a screener should trust `tool`. A
  `sessionId` may be any open session of the run, not only one the extension started.
- **Which grant a method needs.** It is data, `RUN_SERVICE_GRANTS` in
  `@sheavly/extension/run-services/run-service-grants.constants`, not a literal in a scope. A scope
  holds a `ScopeGuard<'<service name>'>` and starts each method with `guard.enter('<method>')`
  (`enter('request', 'tool')` for an argument with a grant of its own); `enter` looks the grant up
  and checks it, after the check that the scope is still armed. A method the table does not declare
  does not compile, and `scopedService` takes the grants a manifest may ask for from the same table.
  A scope that gains a method adds it to the table first:
  `run-service-grants.service.test.ts` fails when a scope's public members and the table differ,
  when a service offers a grant no member needs, and when a method runs without its grant. The
  same table is what `harness/extension-declares-grants` reads to check an extension's calls
  against its manifest before they run (`packages/eslint-config/docs/rules.md`).
- **Switching off.** The host disarms every instance before the extension's own `deactivate` runs,
  wherever it stops the extension's emitter (deactivate, a roll-back, a failed activation). After
  that every method throws a `ScopeDeactivatedError` naming the extension and the service, and
  what the scope had subscribed to is stopped. It does not abort a `runChild` already in flight
  nor cancel the tasks the scope started. A `disarm` that throws is contained and reported
  (a rejected promise it returns is collected best-effort when it settles); the extension host
  returns the errors from `deactivate()`, and from the next call when an activation failed.
- **What the scopes do not hand out.** No scoped service hands out `publish`, `queueNotice` or
  `subscribeRun`. They are not silent: `send` and `report` produce session updates, and a child's
  loop publishes its events.
- **`output:read`** reads the complete output of every command of the run, which can hold secrets;
  grant it as you would the right to read those commands.
- **`node:control`.** `NODE_CONTROL` takes node ids, never task ids: `NodeWorkControl`
  (`@sheavly/runtime/nodes/node-work-control.service`) resolves the node to its task with
  `TaskRegistry.taskIdOf` and checks that the calling session owns the task (`getOwned`), then
  cancels, interrupts or groups it. A node of another session, a released one and one with no
  work read alike, as nothing. The scope cannot know which session is calling: it trusts the
  `sessionId` passed (agents' tools pass the calling one), and a call with no `sessionId` is
  refused (`ScopeArgumentError`), since the registry would read it as every task of the run. So an
  extension with `node:control` can name any session of the run.
- **`sub-agents`** is provided by `agents`, not by the host, and write-only: `share` copies the
  arrays and validates each entry (an object with a non-empty string `name`; no duplicate, no name
  a sub-agent already gets), but does not freeze the tool and hook objects, which are held by
  reference. Nothing can read the shared lists. It is provided per consumer
  (`services.provideFor`) behind the grant `sub-agent:share`, which `agents` declares in its
  manifest's `services.grants`: `share` without it throws an `ExtensionUndeclaredError`
  (`use: 'grant'`). The grant is enforced by `agents`, not by the host
  ([services](../../extension/docs/services.md#services-an-extension-provides-per-consumer)).
  `share` does not check the shared names against the sharer's manifest `tools` and `hooks`.
  What a consumer shared is revoked when its scope is disarmed (it failed after sharing, was
  rolled back or stopped, or `agents` stopped): sub-agents started afterwards do not get it,
  sub-agents already running keep what they were given. A running sub-agent that starts a nested
  one gives it the lists as they are at that call, so a revoke is not carried into it.
- **Verbs reject, not throw.** A method that returns a promise (`cancel`, `runChild`, the output
  services) rejects with a refusal, as the output contract says, instead of throwing before it
  has a promise.

## The scopes and the node registry

Every session and every task is a node of the run's node registry (`@sheavly/runtime`, nodes), and
the scopes read and write it through the session and task registries, which are views of it: a
sub-agent is one agent node, a command or service a node under the session that started it. The
grants keep their meaning: they name what an extension may do to its own sessions and tasks, and
`-any` what it may do to the sessions and tasks of a session id it names (the service cannot check that id, as above). No scope hands out the node
registry, or a node id of someone else's: an extension that wants one for its own work asks for it
through the scope that started the work (`nodeOf`, for the kinds the extension contributed).

**A release reaches an extension through `session-info`.** `onLifecycle` delivers
`session_released` when the run releases a session: the loop does it for a sub-agent as its report
is delivered (`releaseAgent`), and the registry releases the agent node, forgets the session's
queues and then announces it, in one call. Coding's file reads rely on it (`forgetAgent`), so a
release that skipped the announcement would leave a consumer holding what the session was shown.
`session-info-release.test.ts` runs a real sub-agent through the real loop and asserts that the
extension hears the release once, with the node gone. Release a session through
`SessionRegistry.release` or `releaseAgent`, never `NodeRegistry.release` directly: only the
former announces it.

**What a node's writer controls is not printed to the model as it is.** A title, a status, a
command or an error that a model, a tool or an extension wrote is printed through `escapedLine`, and
a body (a task's output, a sub-agent's report) through `escapeTags`. The `data` an extension's node
kind carries (and the `text` and status it sets with `setNode`) is for front ends and must never be
printed: nothing the loop or the task tools read of a task includes it.
`harness/no-unescaped-model-text` fails the direct cases of the fields above; the cases it does not
see, and the text it does not cover (a tool's own error message, for one), are listed in
[the rules](../../eslint-config/docs/rules.md), and a test that passes a closing tag and a newline
through the place holds them.

## The idle sub-agents the host tracks

Internal to the host: no extension sees it. `IdleLimits` is the one caller of the close function.

- **One `IdleAgents` per `runServices` call**, passed to every extension's `child-sessions` scope.
  It holds the running set (the children with a `runChild` in flight, which is what refuses a second
  run with `ChildRunningError`) and the idle-since clock: `session_idle` sets the time, a resume,
  an end or a release drops it. The main session is not tracked.
- **Seeding.** A sub-agent already idle when the instance is made starts from the time the stored
  conversation says it went idle (`restoredIdleSince`) when it was revived, else from now: with no
  stored time it starts counting at the reopen. A stored time is kept within the agent's life: one
  in the future reads as now, one before the agent started as its start. No timer lives here and
  the subscription lasts as long as the registry (so one instance per registry), and nothing needs
  stopping; the `IdleSweeper` holds the timer that reads this clock. `idleSince(id)` undefined means "not idle yet or not tracked": a policy skips it.
- **The never-forget check** (`forgettable`) answers for an agent and every session under it, as
  closing closes them all: `unknown`, `not_idle`, `running`, `group_member` (a task held in an
  `await_tasks` group), `report_pending` (a task whose report is owed), `approval_pending`,
  `queued_messages`. An extension notice in an outbox does not count. It is stricter than the
  scope's own `close`: any member that is not idle refuses (`not_idle`), an ended descendant that
  is not released yet included. `report_pending` also covers a finished task whose result is not
  released yet, and `group_member` a grouped task not released yet.
- **The close** (`closeForgettable`) takes the owner: `closeForgettable({ id, ownerId, reason,
... })` refuses `not_owner` unless the root agent's `parentId` is `ownerId`, so a caller can only
  close what it started (`unknown` stays for an id that does not exist); the sessions under an
  owned root close with it. It then runs the check and closes all or nothing, in the same
  synchronous step, and reports each closed agent with its title, its own parent as `ownerId` (the
  root's is the given owner) and the `ForgetReason`. Titles are read before closing, since a
  released session leaves the registry.
- **The record of closed agents** (`ClosedAgents`, one per `runServices` call, beside
  `IdleAgents`) remembers why each closed sub-agent was closed, for `NodeReader`'s `closed` lookup,
  so `closedReason` of the `nodes` service can answer. It holds at most `MAX_CLOSED_AGENTS` (256)
  node ids in insertion order: recording an id again makes it the newest, and the oldest is
  dropped at the bound. `closeForgettable` writes it, and only after the registry closed the
  agents: every closed agent (the root and each session under it) is recorded with the reason
  (`owner_cap`, `idle_time` or `node_cap`) and the owner's lineage as `ownerIds`, read before the
  close, so the owner and its ancestors may ask and no one else; a refusal records nothing. It is
  memory only: a reopened conversation starts with an empty record and answers as for any
  missing node.
- **The limits** (`IdleLimits`, one per `runServices` call, built after `IdleAgents`) are when the
  host closes an idle sub-agent by itself, always through `closeForgettable` and only the ones the
  starter itself started, and of those only the ones started through the same extension's
  `child-sessions` scope: the caller names the candidates (`among`), a scope its own set of
  started children, so one extension's starts never close another extension's agents, even under
  the same owner. It picks the least recently active by idle-since (never by start time;
  ties keep the order they started in) and, when the never-forget rules protect that one, takes the
  next. Three things use it:
  - **The per-owner cap** (`maxIdleSubAgents` of `runServices`, `MAX_IDLE_SUB_AGENTS` of the
    backend, 16 there and at most 250; 0 or none is off). The cap is per owner and per extension:
    an agent keeps at most that many idle sub-agents of each extension that it started
    (the extension that started the one that went idle, from the scopes' started sets; an agent no
    extension has adopted yet, a restored one, counts with all of the owner's), restored ones
    included; past it the least recently active are closed as `owner_cap`
    until it holds or none left can be closed (it then stays over the cap and tries again at the
    next idle or start; it never fails anything). It is checked when one of an owner's sub-agents
    goes idle, in a microtask, so closing never sends the closed sessions' updates to listeners
    that have not heard of that idle yet, and again at each `startChild` of that owner.
  - **The hard limits**, always on, replace a failure. At `MAX_SCOPE_CHILDREN` in a scope, or at
    `MAX_TREE_NODES` in the conversation (the registry's `too_many_nodes`), `startChild` closes the
    least recently active closable idle agent that scope started under the starter as `node_cap`
    and, for the node limit, tries the registry once more (a second refusal is thrown as it is:
    the registry's own error, not the message below; closing and starting are synchronous, so it
    is a limit that does not arise in practice). With none to close it fails with a
    `ScopeLimitError` that says to close one first, even when other owners' or other extensions'
    idle agents could be closed: closing those frees nothing in this scope, and no extension may
    close another's. Only a sub-agent start does this: a command or a service at the node limit
    keeps the registry's error.
  - **The time limit** (`IdleSweeper`, `idleSubAgentTimeoutMs` and `signal` of `runServices`,
    `IDLE_SUB_AGENT_TIMEOUT_MS` of the backend; 0 or none is off). Every sub-agent idle since the
    cutoff (`now()` minus the time, inclusive) or earlier is closed, per owner and least recently
    active first, as `idle_time` (`IdleLimits.closeIdleSince`), silently: the model is told only
    when it next uses the id. Unlike the cap and the hard limits it ignores which extension
    started the agent, since a time limit is not a start. A close takes the whole subtree under
    the agent, so it is made only when every session in the subtree is past the time: the oldest
    member does not count, and a parent past the time keeps waiting while a child that went idle a
    moment ago is not past it. A message or a run resets the clock (`IdleAgents`). The time is
    wall-clock (`now()`), a laptop's sleep included: a machine that wakes closes everything past
    the time at its first look. The sweeper sweeps once when it is made, which closes the restored agents of a
    reopened conversation that are past the time (their clock is the stored one, clamped, or the
    reopen's), and then on a `setTimeout` chain every quarter of the time, between a second and a
    minute (`sweepIntervalOf`). The timer is `unref`ed, so it never keeps the process alive, and
    is cleared by `stop()` or when the run's `signal` aborts (the backend aborts it on shutdown);
    a tick after that does nothing. A protected agent is skipped and found again at the next look.
    This limit is a courtesy, so every error of a sweep, in a tick and in the first one, is
    dropped after it is handed to the `onIdleSweepError` option of `runServices` (the backend
    leaves it unset, so it is dropped unheard): an unexpected throw must never end the server or
    stop a conversation from opening, and the next tick tries again. The narrow catch of the
    registry's refusals (`registry-refusal.helper`) is only the cap's microtask after an idle.
  - **Known limits.** A scope still holds the id of an agent the host closed until its next sweep
    of released children: `send` and `report` on it say the session was released, `runChild` that
    it is unknown (`SessionError`s, pinned by `idle-limits-scopes.test.ts`). A message to a restored
    agent that is being prepared (its history read before its next run) when the host closes the
    agent reads as 'started another run': the message was not sent and nothing was started, and
    the model starts a new sub-agent; the wording is not specific to this cause.
- `ChildSessionsScope.close` (the `control` tool's `close`) keeps its own rules.

## Testing a scope

`@sheavly/host/testing/scope-run.fake` (`scopeRun`) builds a real harness with the services as an
app builds them and activates fake extensions with the grants you give: `servicesOf(name)` is
the view of the services that extension was handed. `noSubAgentRuns`
(`testing/run-loop.fake`) is the loop runner for a test that never runs a sub-agent.
