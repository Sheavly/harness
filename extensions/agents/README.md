# @sheavly/agents

Sub-agents, the background task tools, command output reading and history search, as one extension that other extensions share their tools with.

`createAgentsExtension` adds the task tools (`task_status`, `await_tasks`), `nodes`
and `inspect` (the nodes below the calling session), `read_output` and `search_output` (when the
host supplies an output store), `start_agent` with
`control` (cancel, message, interrupt or close a node by its id) and the history tools (when the host supplies the `history` service). It is generic: nothing here knows about files
or commands. It reads the run's scoped services from the run services
(`@sheavly/extension/run-services/run-services.utils`) in `activate`, as any extension can, so the host
must supply them (`runServices`): `SESSION_INFO`, `CHILD_SESSIONS`, `BACKGROUND_TASKS`,
`TASK_CONTROL`, `NODES`, `MODEL`, `INSTRUCTIONS` and, with an output store, `OUTPUT_READER`, and,
when the app keeps attachments, `ATTACHMENTS`, which lets `start_agent` hand a sub-agent files of
the conversation by reference (without it a call that names files is refused, saying the run
keeps none). It holds no
registry and does not import the loop: `CHILD_SESSIONS` runs a sub-agent's loop. `INSTRUCTIONS`
is a live view of the system prompt, read when each sub-agent starts, so sub-agents get the
sections other extensions contribute. Its options are
the embedding app's choices only: `subAgentProvider`, `subAgentModels` (the models `start_agent` may start a sub-agent on, chosen by name through its `model` input), `summarizeWith`, and `keepAgentHistory`. One setting is the user's: `agents.allowed-sub-agents`, a list of model
names a sub-agent may run on (empty allows every model). It is a `project` setting, `restricted`
to a trusted workspace, whose `precedence` is `workspace`, so the global, the profile and the
workspace `settings.json` can each set it and the most specific one that does replaces the others
whole: in a trusted workspace a project's list, an empty one included, replaces the user's, so
trusting a project lets it widen the list as well as narrow it (an untrusted project's list is
ignored). `activate` narrows `subAgentModels` by it (`restrictModels`): `start_agent` lists and
accepts only the allowed names, refuses a call with no `model` when the session's own model is not
allowed, and a restored sub-agent whose stored model is not allowed is not run when messaged; a
list with no `subAgentModels` to name allows nothing. It provides `SUB_AGENTS`, a write-only service with one scope per consumer: an extension
that depends on `agents`, requires `sub-agents` and declares the `sub-agent:share` grant shares the
tools and hooks its sub-agents get with `share`, and cannot read or change the lists through the
service; without the grant `share` throws an `ExtensionUndeclaredError`, and after the consumer or
`agents` stops it throws a `ScopeDeactivatedError`. What a consumer shared is revoked when its
scope is disarmed (it failed after sharing, was rolled back, stopped, or `agents` stopped):
sub-agents started afterwards do not get it, sub-agents already running keep what they were
given, and the names are free to share again. `agents`' own output tools are never revoked. At the
end of `activate` it always takes the idle sub-agents a reopened conversation went on with
(`CHILD_SESSIONS.adoptRestored`, under `sub-agent:create`), so no later extension can claim them,
and when the host supplies `history` it remembers how to run each (`rememberRestored`, given the toolset builders `toolsFor` and `createSubAgentTool`), so `control` can message one by its node id: it reads its
stored history through `history`, runs on the model it was stored on (`subAgentProvider(pin)`) and
with the tools shared at that message (read again at each one, so a tool shared later is seen and a
revoked one blocks), and refuses the message, starting nothing, when no model was stored, that model
or a tool its history called is gone (a call to a tool that never existed is ignored), or the
selector throws. One message starts it at a time; a second meanwhile is refused. Without `history` the adopted ones cannot be run (nothing was kept
to run them from): they stay idle, `control` cannot reach them, and only ending the conversation
closes them. Its `sheavly.json` declares the services it requires
(`session-info`, `child-sessions`, `background-tasks`, `task-control`, `nodes`, `model`,
`instructions`),
reads optionally (`output-reader`, `attachments`, `history`) and provides (`sub-agents`, with the grant it
understands, `sub-agent:share`, under `services.grants`), every grant it uses
(`session:read`, `sub-agent:create`, `sub-agent:message`, `sub-agent:observe`,
`sub-agent:report`, `task:start`, `task:read`, `task:cancel`, `task:read-any`,
`task:cancel-any`, `node:read`, `history:read`, `model:call`, `output:read`, `attachment:read`: what each allows is in
[scoped run services](../../packages/host/docs/run-services.md)), its setting
(`agents.allowed-sub-agents`) and every tool it can contribute under any option; the host holds it
to that.

```ts
import { createAgentsExtension } from '@sheavly/agents/agents/agents.helper';
import { SUB_AGENTS } from '@sheavly/agents/agents/agents.utils';

const agents = createAgentsExtension({ subAgentProvider });
// In another extension whose sheavly.json lists "agents" in dependsOn, "sub-agents" in
// services.requires and "sub-agent:share" in grants:
//   services.get(SUB_AGENTS).share({ tools, taskTools, hooks });
```

| Module    | What it holds                                                                                |
| --------- | -------------------------------------------------------------------------------------------- |
| `agents/` | `createAgentsExtension`, `SUB_AGENTS`, `createSubAgentScope` and the options and share types |

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
