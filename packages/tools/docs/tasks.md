# The task tools

`createAwaitTasksTool({ nodeControl })` (`@sheavly/tools/tasks/`) returns the one task tool,
`await_tasks`. It acts through a `NodeControl` (`@sheavly/runtime/nodes/node-control.types`:
`cancel`, `interrupt` and `group`, each by node id for the session of the call; the logic is
`NodeWorkControl`, `@sheavly/runtime/nodes/node-work-control.service`, over a `TaskRegistry`), for
background work: commands started with `run_command`'s `background: true`
([@sheavly/coding](../../../extensions/coding/docs/run-command.md)) and sub-agents
([sub-agents.md](sub-agents.md)), which run as tasks too. The model addresses that work by NODE id
(`c1`, `a2`), as `start_agent`, `run_command` and `nodes` show it, never by task id.

| Tool          | Input             | What it does                                                                                           |
| ------------- | ----------------- | ------------------------------------------------------------------------------------------------------ |
| `await_tasks` | `{ ids, reason }` | Immediately registers a completion group (ids are node ids); holds notices until every member finishes |

There is no status tool: a finished task reaches the model in its notice, and a running one is
seen with `nodes` and `inspect`. Stopping work is not a task tool's job: it is `control`'s
`cancel` ([sub-agents.md](sub-agents.md)), which takes the id of the node that runs it, through the
same `NodeControl`.

- The agent doesn't need to poll to wait: the loop reports finished tasks once at turn
  boundaries. Finite tasks, including sub-agents, keep the run alive automatically by default.
  Persistent commands are started with `start_service` and need not exit before the
  agent finishes ([@sheavly/loop](../../loop/docs/run.md)).
- Inspection is for requested updates or diagnosis, not waits. The running-tasks notice tells the
  agent not to poll: finish independent work, then end a turn without tool calls to let the loop
  wait for required results.
- `await_tasks` is optional and rarely needed: every finished finite task is delivered and wakes
  the agent without it, so its description and result tell the agent never to call it for one task or
  just to wait, only to hold two or more results back until they can arrive together. It
  requires at least one id and a trimmed, nonempty `reason`. The reason explains
  why the results belong together and what decision or next step depends on them, so the agent's
  future self can use them after a summary. Guidance rejects lazy reasons such as "waiting for
  results"; validation checks presence and nonempty text, not a brittle wording rule.
- Group registration returns immediately. `NodeControl.group` resolves each node to its task
  (`TaskRegistry.taskIdOf`) and `TaskRegistry.group` validates unknown ids, duplicates, existing
  group ownership and tasks whose notice was already delivered atomically: an invalid call claims
  no members, and the model sees the refusal as an error result. The tool forwards the calling
  session id, and registry errors become tool error results. The registry holds grouped
  completion notices until all members settle, then the loop delivers the results together with
  the reason.
- `await_tasks` needs a session (`context.session`): the run's tasks share one registry and a
  session sees only its own, so a call with none is refused (`reason: 'unavailable'`) rather than
  shown every session's tasks. A node that never existed, one another session owns, one whose
  work is released (its notice in history holds what it reported) and one with no work give the
  same answer (`unknown_task`, one message shared with `control`), so an id reveals nothing about
  another session's work. Cancelling already finished work returns its status without an error,
  and so does work whose run finished (exit code 0) just as the cancel arrived: it is `completed`,
  not `cancelled`. A command stopped by the cancel has no exit code, even a pipeline whose last
  command had already exited 0. Ungrouped cancellation suppresses the completion notice because
  the caller already knows, so a task that finished first shows its report only in the cancel
  result; cancellation of a grouped member is handled by the registry so it does not bypass the
  group's delivery semantics.
- A UI that wants it includes the tool; a run without background work can leave it out.

## Known limit

Tools take node ids, except the history tools (`search_history`, `read_history_entry`), which
still take a session id because search hits show session ids. They are exempt from the lint rule
by file. Moving them to node ids is a separate follow-up.
