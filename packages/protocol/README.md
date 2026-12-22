# @sheavly/protocol

The wire contract: everything the harness sends a UI or accepts from one (`AgentEvent`,
the channel and tree entries, `ApprovalRequest`, `ApprovalResponse` and the types inside them), as zod schemas.
Every type is `z.infer` of its schema, so the types and what goes over the wire can't drift. It
depends on zod only.

```ts
import type { AgentEvent } from '@sheavly/protocol/event/event.types';
import { agentEventSchema } from '@sheavly/protocol/event/event.validator';
```

A client in another language reads `contract.schema.json`, the whole contract as one JSON Schema,
or `openapi.json`, the HTTP API as an OpenAPI 3.2 document. After changing a schema or a route,
run `npm run schema -w @sheavly/protocol`; a test fails while either file is out of date.

Model-first setup uses `GET /setup/models` to return `ModelOffering` choices and supported hosting
routes. Optional `ModelIdentity` metadata keeps the chosen model separate from its profile UUID,
display name and adapter definition; a model need not have one. Catalogue values
belong to the backend app; this package defines and validates only their wire shapes.

| Module               | What it holds                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event/`             | The loop's `AgentEvent`s and the `ToolArtifact` they carry                                                                                                                                                                                                                                                                                                                                                     |
| `tool-outcome/`      | `ToolOutcomeArtifact`: the one shared artifact (`kind: 'tool_outcome'`) a tool attaches to say how a command ended (`exited` with its exit code, `timed_out`, `no_exit_code`) and where its complete output is stored (`outputRef`); `readToolOutcome(artifacts)` finds the first valid one or returns `undefined`. The harness writes it, so output text cannot change it; a result stored before it has none |
| `session/`           | `SessionRef`, `SessionInfo`                                                                                                                                                                                                                                                                                                                                                                                    |
| `approval/`          | `ApprovalRequest`, `ApprovalResponse`                                                                                                                                                                                                                                                                                                                                                                          |
| `queue/`             | `QueueChanged`, `PromptStarted`, `PromptRefused`: queued lines (and their attachment references) joining, starting or refused; the tree channel's entries are built from them                                                                                                                                                                                                                                  |
| `node/`              | `NodeInfo`: one unit of work of any kind (agent, command, service, extension kind), its state                                                                                                                                                                                                                                                                                                                  |
| `channel/`           | A node's channel: cursors, its `opened`, `updated`, `event`, `closed` entries, a log's shape                                                                                                                                                                                                                                                                                                                   |
| `item/`              | `Item`, what an agent's channel holds for a reply, and `ItemEvent`, its live progress                                                                                                                                                                                                                                                                                                                          |
| `tree/`              | The tree channel: its entries, its snapshot, and the fold from entries to a tree                                                                                                                                                                                                                                                                                                                               |
| `subscription/`      | The subscribe request (with `ui`, `AttachedUiCapabilities`: what a UI following the views channel can draw and take), its limits, and its stream's frames (entry, head, end, snapshot, live); the history page query and its answer                                                                                                                                                                            |
| `node-command/`      | Commands addressed by node: a message to an agent, and the ids a prompt send returns                                                                                                                                                                                                                                                                                                                           |
| `task/`              | Background task states                                                                                                                                                                                                                                                                                                                                                                                         |
| `status/`            | The one status table (session, run, task, node, turn stop)                                                                                                                                                                                                                                                                                                                                                     |
| `message/`           | What a model is sent, and the `PromptPart`s a user typed                                                                                                                                                                                                                                                                                                                                                       |
| `attachment/`        | `StoredAttachment`: a file as a message keeps it, a reference; `AttachmentInput`: one handed over; `AttachmentNotice`: an image the model will not see (fixed reason); `attachmentUploadQuerySchema`: an upload's `name` (its bytes are the route's raw body)                                                                                                                                                  |
| `history/`           | `HistoryMessage`: the stored conversation, above message, session and task                                                                                                                                                                                                                                                                                                                                     |
| `skill/`             | `SkillInfo`: a skill as a UI lists it                                                                                                                                                                                                                                                                                                                                                                          |
| `server/`            | The server's requests, responses and `ServerError` codes (a refused file has its own: `payload_too_large`, `unsupported_type`, `invalid_attachment`, `quota_exceeded`; an upload may also be `request_timeout` or `busy`)                                                                                                                                                                                      |
| `output/`            | `OutputRef`, `OutputLog`: the reference to a command's complete output, and its completeness                                                                                                                                                                                                                                                                                                                   |
| `store/`             | `StoredConversation`: a past conversation as the store lists it                                                                                                                                                                                                                                                                                                                                                |
| `model/`             | A model's id, name and file, `AdapterDescription`, and the `KeyCheck` result                                                                                                                                                                                                                                                                                                                                   |
| `setup/`             | `GET /setup` and the profile, model and credential requests of a setup UI                                                                                                                                                                                                                                                                                                                                      |
| `id/`                | `lowercaseUuidSchema`: the shape of every id a file or folder is named by                                                                                                                                                                                                                                                                                                                                      |
| `profile/`           | A profile's identity and model preferences                                                                                                                                                                                                                                                                                                                                                                     |
| `terminal-settings/` | Global terminal preferences, shared by every profile                                                                                                                                                                                                                                                                                                                                                           |
| `usage/`             | Per-call token usage and cost estimates, and the usage channel: its entries and its snapshot                                                                                                                                                                                                                                                                                                                   |
| `notice/`            | `HarnessNotice`: model and UI data carried by `harness_notice` events                                                                                                                                                                                                                                                                                                                                          |
| `connection/`        | `ModelConnection`: a model call waiting for the network, or retrying an unreachable provider                                                                                                                                                                                                                                                                                                                   |
| `extension/`         | The envelope fields, name patterns and size caps of an extension's events and notices                                                                                                                                                                                                                                                                                                                          |
| `view/`              | The view catalogue: the 16 core components as wire schemas, links, runs, fields and their constraint language, the bounds walk (`validateView`), `viewText`, `resolveCore` (the fallback), `sgrToRuns` and `CATALOGUE`, with its version and changelog                                                                                                                                                         |
| `views/`             | The views channel: `view_put`, `view_patch` and `view_removed` entries, its snapshot, and `applyViewEntry`, the one rule from entries to the views a conversation holds ([the wire model](docs/wire-model.md#the-views-channel))                                                                                                                                                                               |
| `live/`              | The live frames wire: the request (`liveRequestSchema`), a frame's header, the media type allow-list and the caps as constants, and `encodeLiveFrame`, the one writer of the length-prefixed binary format ([the wire model](docs/wire-model.md#live-frames))                                                                                                                                                  |
| `permission/`        | A folder's command permissions: its mode and the commands the user allowed                                                                                                                                                                                                                                                                                                                                     |
| `time/`              | `timestampSchema`: when something happened, in milliseconds since the epoch                                                                                                                                                                                                                                                                                                                                    |
| `api/`               | `API_ROUTES`: every HTTP route's method, path, schemas and `public` flag, a file's routes (`rawBody` in, `bytes` out) included, and the one open route for an extension's actions (`callExtensionAction`: any JSON in and out, validated by the extension's own schemas); `openApiDocument`                                                                                                                    |
| `contract/`          | `contract.schema.json`, generated from the schemas                                                                                                                                                                                                                                                                                                                                                             |
| `version/`           | `PROTOCOL_VERSION`, the semver functions and `checkProtocolVersion`: which side is older                                                                                                                                                                                                                                                                                                                       |
| `handshake/`         | The nonce, instance id and proof schemas, `handshakeProof` and `verifyHandshakeProof`                                                                                                                                                                                                                                                                                                                          |
| `discovery/`         | `DiscoveryFile`: what a running server writes for local clients, and `peekFormatVersion`                                                                                                                                                                                                                                                                                                                       |

`readToolOutcome` never throws on plain data (the JSON a tool result or a stored event holds), but
an object with a throwing getter or a Proxy can make it throw. A UI trusts an outcome only as far
as the tool that returned it: any tool, extensions included, can return one. `outputRef` is a hint
a UI compares with the result text, never an id to fetch by.

Conversation details carry no usage. What a conversation has used, per node and in total, and how
full each agent's context is (`used`, `cached`, `window`, each omitted when unknown, so a client
cannot confuse a missing count with an empty context), comes from the usage route and the usage
channel only. An agent that has made no call may already have a record holding only the `window`
its first call will run against (`calls` 0, no `used`).

Conversation details may carry `ignoredSettings`: what a workspace's `.sheavly/settings.json` asked
for that did not apply. Each entry is `{ layer: 'workspace', name?, file?, reason }` (type
`IgnoredSettingReport`): with a `name`, that entry was left out (`not-declared`, `wrong-type`,
`scope`, `restricted`); without one, the whole file at `file` was left out, or its trust could not
be decided, for a fixed cause (`too-large`, `not-a-file`, `link`, `not-utf8`, `unreadable`,
`not-json`, `bad-shape`, `trust-unavailable`). The object is strict and never carries a value, any
of the file's text or a system message. The list holds at most 20 entries (`MAX_IGNORED_SETTINGS`)
and `ignoredSettingsMore` counts the entries left out of it (absent when none were). Both fields
are absent when nothing was ignored, never an empty list or a zero, so an older client is unaffected.

Before each model call with known context data, a `harness_notice` event carries the same typed
notice the model receives. UIs can display or ignore it through the channels; the payload
contains no model instructions or UI presentation. Completion notices share `TaskCompletionContext`
(`reason`, `startedAt`, `durationMs`, `userMessagesSinceStart`, optional `callId`). Their `context`
field is required. `TaskInfo.reason` is the explicit `await_tasks` reason retained per grouped
task, absent on ungrouped tasks.
`running-tasks` is a transient, nonempty snapshot with at most 10 entries: wire-only task `id`,
title (max 200 characters), agent-authored reason (max 1000 characters), epoch `startedAt`, and
optional `nodeId`, scalar `group` (the first requested member's task id, wire-only) and
`groupNode` (that member's node). The model is shown `nodeId` and `groupNode`, not `id` or
`group`. `total` equals shown entries plus `omitted`; commands and
output are forbidden. Limits are published in `notice/notice.constants.ts`; inferred types are
`RunningTask` and `RunningTasksNotice`. Persistent history rejects this kind.
See [harness notices](docs/contract.md#harness-notices).

## Docs

A prompt a person typed carries a stable `id`; agent-channel entries carry the originating `messageId`.
Both are optional because other user messages (a hook's context) have none. The contract is
versioned by this package's own version (`PROTOCOL_VERSION`, also `contractVersion` in
`contract.schema.json` and `info.version` in `openapi.json`): two versions are compatible on the
same major from 1.0.0, or the same major and minor while the major is 0, with any patch; a
wire-breaking change is a major bump (a minor below 1.0.0) written in its changeset. The constant
is generated by `npm run schema -w @sheavly/protocol`, and `handshakeProof` is the one definition
of the handshake HMAC, served by `QUERY /handshake` beside `GET /health`: the two routes marked
`public`, which answer without the bearer token (every other route is private unless it says
`public: true`). The harness reads only data written under the
contract: see [Version](docs/contract.md#version). A `run_failed` event reports selected error details,
including a bounded stack and cause chain, before the failed session update. These diagnostics
never enter model history.

- [The wire contract](docs/contract.md): what is in it, what stays out, how it is checked, and the
  item lifecycle: how a UI draws an agent's reply.
- [The view catalogue](docs/view.md): what a UI shows, as a versioned set of core components, with
  their bounds, links, constraint language, `viewText`, the fallback and the SGR rule (the design is
  [the UI framework](../../docs/ui-framework.md)).
- [The wire model](docs/wire-model.md): nodes, channels and subscriptions, the model of the wire
  (the old combined stream is gone from the contract; the schema of its stored file lives on in
  `@sheavly/core` for the migration only).
- [The item model](docs/item-model.md): agent channels that carry items with a lifecycle, and the
  record of how it was built (history): what there was before, what the logs cost, the three
  kinds of item, and the layers with their status.
- [Where each old entry went](docs/wire-model-mapping.md): history. Every entry of the old stream
  and the channel and entry type it became.
- [Who changed with the wire model](docs/wire-model-consumers.md): history. Every workspace that
  read or wrote the old stream, and what changed in each.
