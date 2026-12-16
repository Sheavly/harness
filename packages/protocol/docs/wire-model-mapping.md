# Where each old entry went

**Historical.** This page is the record of a decision. The wire model ([wire-model.md](wire-model.md))
replaced the combined stream, whose route and types are removed from the contract (the loop's events
are what it carried). The page maps every entry the old stream carried to a channel and an entry
type, so that none was left without a place. It was part of the decision, and the schemas
followed it. The names of the old stream's types below (`StreamEntry`, `SessionUpdate`,
`TaskUpdate`, `ApprovalUpdate`, `QueueUpdate`) no longer exist in `@sheavly/protocol`: the stream
file's schema is `legacyStreamEntrySchema` in `@sheavly/runtime`
(`format-steps/stream-to-channels/stream-form-entry.validator`), read only by the format steps
that move the stream; the observer
update types are in-process types of the runtime packages (`SessionUpdate`, `TaskUpdate`,
`ApprovalUpdate`) and of the host (`QueueUpdate`), never on the wire. Only the loop events section
is checked against the current `AgentEvent` union (by a test).

Channels: **agent** is an agent node's own channel (the main agent's or a sub-agent's), **tree**
is the conversation's tree channel, **command** is a command or service node's channel. A
**phase 1** entry keeps its content and is only wrapped in the new envelope; the item model of
phase 2 (#434, built: [the item model](item-model.md), [the item lifecycle](contract.md#the-item-lifecycle))
changes how some are shaped: the six events that items replace are not entries of an agent channel
(the rows below say so).

## What a stream entry field became

_Historical._ The "Today" column is the old stream as it was.

| Today                  | In the model                                                                                                                                                                                                                                   |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `seq` (one per tree)   | The channel's cursor, per channel                                                                                                                                                                                                              |
| `sessionId`            | The channel: a session's entries are its node's channel                                                                                                                                                                                        |
| `messageId`            | Kept on agent-channel entries: the originating user message                                                                                                                                                                                    |
| `at`                   | `at`                                                                                                                                                                                                                                           |
| `kind`: `event`        | An agent-channel `event` entry wrapping the event, or `event_omitted` when it is too large to store; the events the items replace are an `item` entry instead (older releases merged adjacent `text_delta` events of a session into one entry) |
| `kind`: `update`       | The tree channel (a node's lifecycle) and the node's own `opened` and `closed`                                                                                                                                                                 |
| `kind`: `approval`     | The tree channel                                                                                                                                                                                                                               |
| `kind`: `task`         | The tree channel, and the command or service channel's `opened` and `closed`                                                                                                                                                                   |
| `kind`: `queue`        | The tree channel, as the conversation's own notices. A prompt that starts is also the main agent channel's `run_started`                                                                                                                       |
| `session` filter       | A subscription to that node's channel                                                                                                                                                                                                          |
| `subtree` filter       | A subscription to each channel of the subtree, found from the tree channel                                                                                                                                                                     |
| `approvals` filter     | The request's `approvals` flag, kept: it says this client answers approvals. A subscription to the tree channel alone does not, as a read-only sidebar also subscribes to it                                                                   |
| `replay`               | `from: start`                                                                                                                                                                                                                                  |
| `Last-Event-ID` resume | The client's last cursor for each channel, sent again in the request body                                                                                                                                                                      |

## Loop events (`AgentEvent`, 24)

All stay on the agent channel of the session that produced them, as `event` entries, unless the
row says otherwise. The loop publishes every one of them to the run feed, which the channel writers hear (the combined stream they once went to is gone). In the item
model (#434), `text_delta` is live only, as the deltas of a message item, and `reasoning`,
`tool_call_started`, `tool_batch`, `tool_result` and `task_running` are not stored on an agent
channel either: the `item` entry holds what they said. The other rows marked live stay stored
entries, and may become live frames later ([the item model](item-model.md)).

| Event                 | Where and how                                                                                                                                                                                                                                                                                                                                                                                                                   |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `run_failed`          | Agent channel. The node's state on the tree channel follows: a sub-agent closes as `failed`, the main agent returns to `idle`                                                                                                                                                                                                                                                                                                   |
| `usage`               | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `harness_notice`      | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `text_delta`          | Live only: the deltas of a message item (`item_delta`); the completed message is the `item` entry                                                                                                                                                                                                                                                                                                                               |
| `reasoning`           | A `reasoning` item, which holds the opaque state kept for replay                                                                                                                                                                                                                                                                                                                                                                |
| `model_connection`    | Agent channel, live                                                                                                                                                                                                                                                                                                                                                                                                             |
| `reasoning_activity`  | Agent channel, live                                                                                                                                                                                                                                                                                                                                                                                                             |
| `tool_call_started`   | Not an entry: the start of a tool item, a live `item_started` with the call's header                                                                                                                                                                                                                                                                                                                                            |
| `turn_end`            | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `tool_batch`          | Not an entry: a tool item holds its own call, and a reader of channels draws no list of the turn's calls                                                                                                                                                                                                                                                                                                                        |
| `tool_result`         | Not an entry: the result is inside the tool item (`item` entry), told when the tool settles                                                                                                                                                                                                                                                                                                                                     |
| `task_running`        | In place of `tool_result` for a call that launched a node; an agent channel holds it as the tool item's `task` (the node's id as `nodeId`, no result). The event carries the child's node id as `nodeId` (the child does not exist when `tool_call_started` is sent), next to a `TaskInfo` whose `id` is only a counter and whose `agentSessionId` names the session a sub-agent runs. The new node appears on the tree channel |
| `task_completed`      | Agent channel of the session that started the node: what the model is told at the next turn. The node's own end is the tree channel's and its channel's `closed`                                                                                                                                                                                                                                                                |
| `message_received`    | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `run_state`           | Agent channel, live. It is finer than the node's `running`/`idle`: `waiting` with its count of grouped tasks stays here                                                                                                                                                                                                                                                                                                         |
| `context_added`       | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `model_input_changed` | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `summary_started`     | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `summary_done`        | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `summary_failed`      | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `hook_failed`         | Agent channel                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `storage_failed`      | Tree channel, as a conversation notice: it is about the conversation, not a node, and today the event's own `seq` is 0, outside any run                                                                                                                                                                                                                                                                                         |
| `extension_event`     | Tree channel, as a conversation notice, as today (outside any run, with the event's own `seq` 0). What an extension writes with `emit.entry` for a node of its own kind is an entry on that node's channel, not an event                                                                                                                                                                                                        |
| `done`                | Agent channel: the run's end and how it ended. On the tree channel the node goes `idle` (main agent) or closes with that outcome (sub-agent)                                                                                                                                                                                                                                                                                    |

## Session updates (old stream, 8)

_Historical: these were the old stream's `SessionUpdate`s; the type is now the runtime's in-process
observer type (`@sheavly/runtime/sessions/sessions.types`), not on the wire._

A session is a node. These become the node's lifecycle, which the tree channel carries and the
node's own channel opens and closes with.

| Update             | Where and how                                                                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------- |
| `session_started`  | Tree channel: a node opened (kind `agent`, with its parent and the spawning tool call). Its channel's `opened` |
| `session_status`   | Tree channel: the node's status text (`report_status`) changed                                                 |
| `session_message`  | Agent channel of the receiving session: a message queued in its inbox. `message_received` is its delivery      |
| `session_idle`     | Tree channel: state `idle`                                                                                     |
| `session_resumed`  | Tree channel: state `running`. The run it starts is the agent channel's `run_started`                          |
| `session_model`    | Tree channel: the node's model and effort changed. A sidebar reads the model there                             |
| `session_ended`    | Tree channel: a terminal state, with how the last run ended. The channel's `closed`                            |
| `session_released` | No wire entry, and extensions are told of it through the host's scope: see "Decisions this leaves" below       |

## Task updates (old stream, 2)

_Historical: these were the old stream's `TaskUpdate`s; the type is now the runtime's in-process
observer type (`@sheavly/runtime/tasks/tasks.types`), not on the wire._

A task is a node, and a sub-agent is the same node as its session, so the join through the tool
call id goes away.

| Update         | Where and how                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `task_started` | Tree channel: a node opened (kind `command` or `service`; a task of kind `agent` is the `session_started` node). The channel's `opened` |
| `task_ended`   | Tree channel: a terminal state, with the exit code and the bounded output preview. The channel's `closed`                               |

## Approval updates (old stream, 3)

_Historical: these were the old stream's `ApprovalUpdate`s; the type is now the runtime's
in-process observer type (`@sheavly/runtime/approvals/approvals.types`), not on the wire. The tree
channel's approval entries are what the wire carries._

All on the tree channel, each with the id of the node that asked (`sessionId` then), so one
subscription tells a front end that anything waits for the user.

| Update               | Where and how                  |
| -------------------- | ------------------------------ |
| `approval_requested` | Tree channel, with the node id |
| `approval_resolved`  | Tree channel                   |
| `approval_cancelled` | Tree channel                   |

## Queue updates (old stream, 3)

_Historical: these were the old stream's `QueueUpdate`s; the type is now the host's in-process
type (`@sheavly/host`, `conversations/inputs.types`). On the wire the three are the tree channel's
entries, built from `QueueChanged`, `PromptStarted` and `PromptRefused`, which `queue/` keeps._

The queue belongs to the conversation, not to a node, so all three are conversation notices on the
tree channel.

| Update           | Where and how                                                                                          |
| ---------------- | ------------------------------------------------------------------------------------------------------ |
| `queue_changed`  | Tree channel                                                                                           |
| `prompt_started` | Tree channel, and the main agent channel's `run_started` (cause `prompt`). See "Decisions this leaves" |
| `prompt_refused` | Tree channel                                                                                           |

The updates carry a line's attachment references (`queuedAttachments`, `attachments`), and the
tree channel's entries leave them out, saying `attachmentsOmitted`, when they would not fit an
entry. `run_started` holds the prompt's `attachments` the same way.

## Decisions this leaves

_Historical: "today" in this section is the old stream's behaviour at the time of the decision._

Mapping every entry showed three places where that behaviour did not carry over by itself. The
first is for #423, the second for #422, the third for the release of the protocol.

1. **`session_released`.** The registry forgets a sub-agent's ended session once its report was
   delivered. Nodes need no wire entry for that: a closed node stays in the tree channel's
   snapshot, with its channel and its report, until the conversation closes, and a front end
   decides what to show. Two things react to the event today. The host's `session-info`
   service forwards it to extensions as part of `SessionLifecycleUpdate` (`onLifecycle`), and
   coding's file reads are one such listener: they call `forgetAgent` on it. The terminal's
   renderer handles the event and draws nothing, since the ended card is already in the
   scrollback, so it needs no replacement. `onLifecycle` is an extension-facing API, and an
   extension cannot hold a registry (#102), so it keeps delivering a release to extensions, with
   the node registry's release as its source and the host's scope as the way it reaches them.
   Whether the registry may still forget the live object, and what the scope sends when it does,
   is #423's and #424's.
2. **`prompt_started` before the run's entries.** Today the stream's one order guarantees that
   `prompt_started` comes before the entries of the run it starts. Per-channel cursors do not
   order across channels. The link that carries it is the message id: `prompt_started` names the
   user message, and the run's agent-channel entries already carry `messageId`. `prompt_started`
   held only the line's `text`, so the tree channel's entry of that type carries the message id
   too (`TreeChannelEntry`), and every prompt, queued or started, returns it in its answer: the
   conversation gives it when it accepts the line, not when the line starts. The agent's own
   channel says where each run starts as well: a `run_started` entry (`cause` `prompt`, with the
   prompt's `text`, or `wake`, with none, for the run the conversation starts itself to deliver
   finished work, which the stream marks nowhere), naming the user message the run answers. A
   client that follows only the main agent's channel reads `run_started`, the run's events and
   `done` in one order, with no need of the tree channel to tell where a run begins.
3. **A stream that still parses.** A stored stream written in the old layout does not parse
   under the new schemas. Conversations are migrated when first opened (#437), and the protocol
   change is wire-breaking, as the contract's "Version" says.
