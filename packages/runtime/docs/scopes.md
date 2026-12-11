# Scoped services

An extension never holds a `SessionRegistry`, a `TaskRegistry` or the `NodeRegistry` they are
views of (`harness/extension-no-runtime-registries` reads the registries from the host's `Harness`
type, so the node registry is denied without being named): the node registry reaches every node of
the conversation, which skips the scoping below. The host builds, per extension,
a narrow service whose type is declared here (`@sheavly/runtime/sessions/session-scope.types`,
`@sheavly/runtime/tasks/task-scope.types`) and whose methods each check a **grant**: a
`<noun>:<verb>` string in the extension's `sheavly.json` `grants` list. The host implements the
types; this package only defines them. A grant limits what the service does for an extension,
not what Node code can do: this is least privilege, not a sandbox.

## Sessions

| Type                | Service          | Grants checked                                                                                                                                                                     | What it omits                                                                                |
| ------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| `SessionInfoView`   | `session-info`   | `session:read`                                                                                                                                                                     | message content, inboxes, every write, `RunSession`                                          |
| `ChildSessionScope` | `child-sessions` | `sub-agent:create` (`startChild`, `setModel`, `runChild`, `close`, `adoptRestored`), `sub-agent:message` (`send`), `sub-agent:observe` (`onUpdate`), `sub-agent:report` (`report`) | `publish*`, `end`, `idle`, `resume`, `release*`, `subscribeRun`, notices, `'user'` as sender |

- `SessionInfoView.onLifecycle` delivers `{ type, session }` for `session_started`, `session_idle`,
  `session_resumed`, `session_ended` and `session_released` only.
- `ChildSessionScope` acts only on children it owns: ones it started, and ones it adopted with
  `adoptRestored`. The parent of `startChild` is the main session or an owned child, and `send`
  comes from the main session or an owned child. What it returns is a frozen copy of its own
  record, so a ref cannot be changed to name another session.
- `adoptRestored` takes the idle sub-agents a reopened conversation went on with
  (`SessionRegistry.takeRestoredAgents`), parents first, those whose parent is the main session or
  an already owned child, up to `MAX_SCOPE_CHILDREN`. The first scope that asks gets them, a second
  finds none, and it is empty for a conversation that was not reopened.
- `runChild` owns the plumbing into the loop. The scope builds the `RunSession` and passes the full
  registries to the loop itself, and cancels the child's tasks when it ends; the extension never
  holds either. Its parameters are those of the loop's `runSession` minus `tasks` and `session`,
  plus the `child` it started and `onRunEnd`, called when the loop has returned and before the
  cancel. It refuses a child that is not owned, has ended, or is already running.
- A scope holds at most `MAX_SCOPE_CHILDREN` (250) sub-agents that are not yet released
  (`@sheavly/host`, `ScopeLimitError`): a quarter of the nodes a conversation holds, so one
  extension, or the sub-agent tool, cannot take them all. A child released elsewhere stops counting.
  At the limit the host first closes the least recently active idle sub-agent that nothing
  protects, among those this scope started under the starter, and fails only when none can be
  closed.
- No scoped service hands out `publish`, `queueNotice` or `subscribeRun`. `send` and `report` do
  produce session updates, and a child's loop publishes its events.

## Background tasks

| Type                  | Service            | Grants checked                                                                                              | What it omits                                                                 |
| --------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `BackgroundTaskScope` | `background-tasks` | `task:start` (`start`), `task:read` (`get`, `report`, `list`, `observe`), `task:cancel` (`cancel`, `group`) | other extensions' tasks, `cancelAll`, `cancelSession`, deliveries, `release*` |
| `NodeControl`         | `node-control`     | `node:control` (`cancel`, `interrupt`, `group`), each by node id                                            | `start`, `cancelAll`, `cancelSession`, deliveries, `release*`, task ids       |

`NodeControl` (`nodes/node-control.types.ts`) is what the `control` and `await_tasks` tools do to
the work of every node of the calling session, whatever started it. `NodeWorkControl`
(`nodes/node-work-control.service.ts`) is its logic over a `TaskRegistry`: it resolves the node to
its task with `taskIdOf`, checks that the session owns it, and answers nothing for a node that is
not the session's. `interrupt` is a cancel with `TASK_INTERRUPT_REASON` as the abort reason, which
`control`'s `interrupt` uses to stop a sub-agent's run for a correction. Its `sessionId` is always
required, because `TaskRegistry` reads an absent one as every task of the run. The host scope
cannot know the calling session: it trusts the `sessionId` passed, so `node:control` lets an
extension name any session of the run.

## Nodes

| Type             | Service   | Grants checked                                                      | What it omits                                          |
| ---------------- | --------- | ------------------------------------------------------------------- | ------------------------------------------------------ |
| `NodeInspection` | `nodes`   | `node:read` (`list`, `subtree`, `get`, `closedReason`), all of them | every write, `release`, the registries, other branches |
| `HistoryReader`  | `history` | `history:read` (`sessions`, `log`), all of them                     | every write, the registries, other branches, ancestors |

`HistoryReader` is what the history tools and `inspect`'s activity section read through.
`sessions(sessionId)` answers the session and every session started under it, at any depth,
released ones included, oldest first (empty for a session that never was); `log({ sessionId,
target })` gives a read-only log (`read(from?)` only) of `target`, or nothing when `target` is not
that session or under it. The subtree rule is the pure `sessionsUnder`
(`sessions/history-sessions.utils`). A session sees no history above or beside it.

`NodeInspection` is what the `nodes` and `inspect` tools read through, and `NodeReader`
(`nodes/node-reader.service`) is the one implementation. Every call names the session it is about,
and answers for that session's own node and everything under it, at any depth: `list` the nodes
below it (without its own), `subtree` with it at depth 0, and `get` one node with the task that
runs it and its whole report. Siblings read running first, then the most recently active. A node of
another branch, a released one and one that never was read alike, as nothing. This is the
visibility `NodeRegistry.list(caller)` has too: the nodes under the caller at any depth, and the
nodes nobody started, where it once showed only the nodes the caller started itself.

`closedReason({ sessionId, id })` is the one answer about a node that is gone: the bare reason
(`CLOSED_NODE_REASONS`: `owner_cap`, `idle_time`, `node_cap`) a host closed a sub-agent for, or
nothing. `NodeReader` takes an optional `closed` lookup (`ClosedNodeLookup`, `id` to the reason and
the `ownerIds` allowed to ask) and answers only when the node is no longer in the registry and
`sessionId` is one of the `ownerIds`: the owner and its ancestors when it was closed. Without a
lookup, for a live node, for another branch and for an id never recorded it is nothing, so an id
reveals no more than before.

## Starting work

`startWork({ tasks, work })` takes a `TaskStarter` (`{ start(work: WorkDefinition) }`), which both
`TaskRegistry` and `BackgroundTaskScope` satisfy. It stays the only source file that calls
`start`, so a work kind's policy is still decided by its factory (`harness/no-direct-task-start`).

A sub-agent's task can be told the session it runs (`WorkDefinition.agentSessionId`), which pairs it
with that sub-agent's node and has the loop release the session with the task; the task's snapshot
carries it (`TaskInfo.agentSessionId`). Work of another kind that is told one runs none: it has
neither a session in its snapshot nor one released with it. The harness's `start_agent`
says it, and it starts the child and its task through one extension (`agents`), so
`BackgroundTaskScope.start` keeps the field only for a session that extension's own
`child-sessions` scope started, and drops it for any other: an extension cannot name another's
child (or the main session), take its node or have it released. The loop adds its own check when it
releases, a session is released only if it is a child of the session whose turn it is.
