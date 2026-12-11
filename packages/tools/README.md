# @sheavly/tools

The generic tools: nothing about files or commands, so any LLM project can include them. A UI
picks which ones a run gets and builds them on the run's scoped services (the structural types of
`@sheavly/runtime` and `@sheavly/core`: a task control, a child-session scope, an output reader),
never on a registry the tool could misuse.

`createSubAgentTool` optionally accepts `selectProvider`, called when an agent starts, to capture
the parent's provider and model/effort selection. The child and its descendants retain that snapshot
when the main conversation later switches. A supplied selection is recorded on the child's session.
Given a `pin` (the model and effort a restored sub-agent was stored on) it selects that model
instead, without changing the active one, and answers nothing when the model is gone: the message
that wakes the restored sub-agent is then refused, as it is when the selector throws or no model was
stored (`rememberRestored`; one message at a time starts it, see
[sub-agents](docs/sub-agents.md#after-a-reopen)).
`models` (the names the parent may choose, and a `select` for each) lets `start_agent` take a
`model` by name and run that sub-agent on it, without changing the active model;
`restrictModels` narrows them to the names an app allows, and `start_agent` then also refuses a
call that would run on the parent's own model when it is not allowed
([sub-agents](docs/sub-agents.md)).
Pass `baseInstructions` to share host guidance before the child role. Child `instructions` remain
extras after that role; the factory neither imports host prompt text nor copies parent history.
The compact child role covers assignment scope, status reporting, parent steering and a useful
handoff. Shared guidance is injected once rather than repeated in that role.

```ts
import { NodeWorkControl } from '@sheavly/runtime/nodes/node-work-control.service';
import { createAwaitTasksTool } from '@sheavly/tools/tasks/await-tasks.tool';
import { createSubAgentTool } from '@sheavly/tools/sub-agent/sub-agent.tool';
import { createWebFetchTool } from '@sheavly/tools/web-fetch/web-fetch.tool';
import { createWebSearchTool } from '@sheavly/tools/web-search/web-search.tool';
import { createTavilySearchBackend } from '@sheavly/tools/web-search-backends/tavily-search.helper';

const tools = [
  createWebFetchTool(),
  // The app explicitly selects a backend; the search tool has no default.
  createWebSearchTool({ backend: createTavilySearchBackend() }),
  // Groups work by node id, through a `NodeWorkControl` over the run's task registry.
  createAwaitTasksTool({ nodeControl: new NodeWorkControl({ tasks: harness.tasks }) }),
  // `scopes` are the run's session and task scopes (see docs/sub-agents.md), not its registries.
  createSubAgentTool({ scopes, provider, tools: [] }),
];
```

| Module                 | Tools                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `tasks/`               | `await_tasks`: group the completions of background work, by node id                                                                        |
| `nodes/`               | `nodes`, `inspect`: list the nodes below the calling session as a bounded tree, and look into one, with its activity on request            |
| `control/`             | `control`: cancel, message, interrupt or close a node by its id, the one tool to stop or steer running work                                |
| `output/`              | `read_output`, `search_output`: read ranges of, and search, a command's stored complete output                                             |
| `sub-agent/`           | `start_agent`, `report_status`: start sub-agents, and what they report about themselves                                                    |
| `history/`             | `search_history`, `read_history_entry`: bounded, paginated search and exact reads of the original history of the calling session and below |
| `web-fetch/`           | `web_fetch`: bounded public HTTP(S) reading, HTML as Markdown, no credentials                                                              |
| `web-search/`          | `web_search`, `SearchBackend`, `WebSearchArtifact`, `isWebSearchArtifact`: provider-neutral search with bounded structured results         |
| `web-search-backends/` | `createTavilySearchBackend`, `TavilySearchOptions`: app-selected concrete search transports                                                |

The package exports `tool`, `helper`, `types` and `utils` kinds, not individual files. Besides
factories and contracts, the existing modules' helpers and utilities are reachable by their defining
subpaths: web-fetch address, body, request and content handling; sub-agent instructions and selection
helpers; and search execution, bounding and artifact validation. Their signatures and doc comments
state the constraints for direct use. Apps normally use the tool factories, supply trusted
transport dependencies and use the artifact guard rather than composing low-level operations.
`testing/` exposes source-only HTTP fakes for tests, never production network fallbacks.

Model-facing tool descriptions, parameter guidance and instruction-bearing result boilerplate live
in adjacent `*.prompt.ts` modules. These internal modules hold string tables and pure renderers;
tools pass validated limits, selected backend names and prepared task/session facts into them.
Validation, execution, factual status/error output and the `NO_REPLY` fallback remain outside
prompt modules. The child role is in `sub-agent/sub-agent.prompt.ts`; shared instruction assembly
remains available through the existing sub-agent utility. Prompt modules are not package exports.

## Docs

`nodes` and `inspect` (`createNodeTools({ nodes, history? })`, over a `NodeInspection` and a `HistoryReader`) show an agent the nodes
below it: its own children by default, running first and then the most recently active, with
`depth`, `kind`, `state` and `active_within_minutes` to widen or narrow it. The listing holds at
most 40 nodes and counts the rest (`+N more not shown`); an idle sub-agent carries how long it has
been idle and the first line of its last report. `inspect` shows one node: its fields, the task that
runs it, its report (cut at 4,000 characters, marked) and the end of its output (2,000, with the
`output_ref` to read the rest). Every title, status, command, error, report and output a node
supplies is untrusted: a title, status, command and error is one escaped line, and a report and an
output keep their lines with their tags swapped, as `read_output` does, between two
lines of dashes longer than any run in the body, so none can close the envelope it is shown in,
imitate a notice header or pass a forged line off as the tool's own. An id of another branch, a released
node and one that never was read alike (`not_found`), except an id a host closed to keep within a
limit: for the agent that started it and its ancestors `inspect` and `control` (and only they:
`await_tasks` answers with the generic task text) give one fixed sentence for the
reason, that it was closed to stay within that limit, that its history can still be searched with
`search_history` and that `start_agent` starts a new sub-agent (`closedNodePrompt`, through
`missingNodeError`), never with its title.

`inspect` also takes `activity` (add what the sub-agent did) and `since` (with `activity`, only
entries after that entry number). The section is read from the sub-agent's stored history through
the history service: its prompts, replies, tool calls, results and errors, oldest first, at most 20
entries a call, each piece cut to one line of 200 characters, credentials redacted, every line
escaped and the block between two lines of dashes. Entry numbers are the log's own and permanent, so
`since` with the last number shown returns only what is new. Without the history service, or for a
node that is no sub-agent or keeps no stored history, a note replaces the section. A released
sub-agent has no node, so `inspect` cannot address it; `search_history` still reaches its history.

Required task results arrive automatically through the loop, and the running-tasks notice tells
the agent to finish independent work and yield without tool calls rather than poll; services need
not exit before a prompt finishes. `await_tasks({ ids, reason })` takes node ids (the ones
`start_agent`, `run_command` and `nodes` show), acts through a `NodeControl`, registers a group
immediately and holds its completion notices until
all members finish. Its required reason explains the dependent decision or next step to the agent's
future self after a summary, rather than merely saying "waiting for results". A task whose notice
was already delivered is refused with an error result: finished work reaches the model once.

`read_output` and `search_output` (`createOutputTools(store)`) read a command's complete stored
output by `output_ref`, which `run_command` and the task-finished notice print next
to the bounded preview. Give them the one conversation's `OutputStore`: a reference that is not in
it is `not_found`, so a call cannot reach another conversation's logs, and a reference is a UUID,
never a path. `read_output` returns up to 64 KiB from a byte offset on character boundaries with
`next_offset` until the end, so even one huge line is retrievable in pieces. `search_output` is a
literal, case-sensitive scan that returns offsets and snippets and a `next_offset` when it stopped
early. A log still capturing grows; an `INCOMPLETE` one says why. Returned text is data the
command printed, fenced with angle brackets escaped. Missing or unreadable output is an explicit
error, never an empty result.

- [Sub-agents](docs/sub-agents.md): starting them, what they get, status reporting.
- [The task tools](docs/tasks.md): checking on and stopping background work.
- [Web fetch](docs/web-fetch.md): limits, content types, address and domain rules, cancellation.
- [Web search](docs/web-search.md): selecting a backend, Tavily access, structured results and failures.
