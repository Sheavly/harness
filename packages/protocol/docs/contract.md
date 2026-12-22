# The wire contract

What is in the contract, what stays out, and how it is kept honest.

The model of nodes, channels and one subscribe endpoint is written in
[the wire model](wire-model.md), its schemas are described in
[The wire model's schemas](#the-wire-models-schemas), and `QUERY /conversations/{id}/subscribe`
serves it: the client's subscription helpers, the terminal's chat, the demo and the workbook read
channels. The combined stream is gone from the contract: its route and its types (the stream
entry and the session, task, approval and queue updates) are removed. The loop's events are what it
carried, and an agent channel stores them or, for the ones the items replace, the items
([the item lifecycle](#the-item-lifecycle)).

## What is in it

`@sheavly/protocol` is the bottom layer: everything the harness sends a UI or accepts from one
(`AgentEvent`, the channel and tree entries, `ApprovalRequest`, `ApprovalResponse` and the types inside them),
defined once as zod schemas. Every type is `z.infer` of its schema, so the TypeScript types and
what goes over the wire can't drift. It depends on zod only: its `package.json` lists no
workspace package, and the layout check holds it to that.

- A TypeScript UI imports the types (`@sheavly/protocol/event/event.types`) and can parse what it
  receives with the schemas (`event.validator`).
- Any other client reads `packages/protocol/contract.schema.json`, the whole contract as one JSON
  Schema (draft 2020-12, every type under `$defs`). `npm run schema -w @sheavly/protocol` writes it
  from the schemas, and a test fails when the committed file is out of date.
- A loop test (`wire-contract.test.ts`) parses every event of a scripted run
  against its schema.
- Ids are branded: `SessionId`, `CallId`, `TaskId` and `ApprovalId` (each `<x>IdSchema`, a
  `z.string().brand<…>()`), so one kind can't be passed where another goes. The brand is
  type-only, so on the wire and in `contract.schema.json` each is a plain string, named under
  `$defs`. A value gets its brand by being parsed (a TypeScript UI parses what it receives, or
  `sessionIdSchema.parse(id)`), never by `as` (`harness/branded-ids`, `harness/no-brand-cast`).
- An event inside an agent channel's `event` entry is an `EntryEvent`: the same as an
  `AgentEvent`, except that its `done` has no `messages`, so the history isn't in it; a UI reads
  the history on its own. `ENTRY_EVENT` (`'entry'`) is the SSE event name of the subscription
  route's entry frames.
- Only the wire contract lives there. What a provider streams (`StreamEvent`, `StopReason`) and
  the code contracts (`Tool`, `Hook`, `Adapter`) stay in `@sheavly/core`, and the queue's generic
  `Sequenced<T>` in the loop.

**In-process, not on the wire.** The observer update types are hand-written types of the runtime
packages and are not in the contract: `SessionUpdate` (`@sheavly/runtime/sessions/sessions.types`),
`TaskUpdate` (`@sheavly/runtime/tasks/tasks.types`) and `ApprovalUpdate`
(`@sheavly/runtime/approvals/approvals.types`); the host's `QueueUpdate` is in
`@sheavly/host` (`conversations/inputs.types`). On the wire the queue's changes are the tree
channel's entries, built from `QueueChanged`, `PromptStarted` and `PromptRefused`, which `queue/`
keeps. The old stream file of a conversation stored before the channels (`stream.jsonl`) is read
only by the format steps that move it, with a schema frozen in the folder of the first of them
(`stream-form-entry.validator` in `@sheavly/runtime`'s `format-steps/stream-to-channels/`); it is
read-only, goes with the migration and is not part of the wire contract.

## Attachments in messages

A user or tool message may carry `attachments`: at most `MAX_ATTACHMENTS_PER_MESSAGE`
`StoredAttachment`s (`attachment/`), and at most `MAX_MESSAGE_ATTACHMENT_BYTES` in all. A stored
attachment is `{ attachment, mediaType, name?, bytes, facts? }`: a reference to bytes in the
conversation's attachment store, the file's media type and name, its size, and a few `facts` its
attachment type read from the bytes (an image's `width` and `height`, a PDF's page count).
History, events and streams carry this and never the bytes, so a message stays small however many
files it holds. The protocol knows no file format: a media type is any lowercase `type/subtype`,
and which ones a run accepts is decided by its attachment types, so a new format is an
extension, never a change here. An `AttachmentRef` is a lowercase uuid, never a path, and names a
blob of its own conversation only: whatever resolves one must check that, since the schema cannot.

A caller hands an attachment over as an `AttachmentInput`: `{ mediaType, name?, data }` with
base64 `data` (at most `MAX_INLINE_ATTACHMENT_BASE64_CHARS`), or `{ attachment }` for one it
uploaded, exactly one of the two. Before anything keeps it, the host has the attachment type for
its media type check the bytes, takes the facts from them, stores it and keeps the reference. The
field is absent when there are none, so an older reader is unaffected. `attachmentPlaceholder`
writes the text (`[image: 1280x800 png]`, or the name, type and size of any other file) a model
that cannot take the file, a summary or a UI says in its place.

## The wire model's schemas

The schemas of [the wire model](wire-model.md) are in the contract.
`SubscribeRequest`, `SubscribeFrame` and the channel entries (a node's and the tree's) are what
`QUERY /conversations/{id}/subscribe` reads and answers, and `TreeSnapshot` is what
`GET /conversations/{id}/tree` answers; `MessageNodeRequest` and `PromptSent` are the body and the
answer of the node message and prompt routes.
They are in `contract.schema.json` by name (`NodeInfo`, `Cursor`, `ChannelBoundary`,
`ChannelEntry`, `ChannelLog`, `ItemId`, `Item`, `ItemEvent`, `TreeChannelEntry`, `TreeSnapshot`,
`SubscribeRequest`,
`ChannelHeadFrame`, `ChannelReplayedFrame`, `ChannelEndFrame`, `SubscribeFrame`, `MessageNodeRequest`, `PromptSent`),
and the views channel's as `ViewsChannelEntry`, `ViewsSnapshot` and `ViewsRecord` (the `Views…` names are not the catalogue's:
the catalogue's fingerprint reads the `View…` ones). A view's `root`
is described there by its input, which is unconstrained: `validateWireView` runs first and the schema
of a `ViewComponent` after it, and a reader in another language checks a root against
`ViewComponent` and the bounds of [the view catalogue](view.md#the-bounds). `ViewComponent` is
an `anyOf` of the 16 strict core components and one open branch: an object whose `type` matches
the type-name pattern and is not one of the 16 core names (a `not` over the core types), with its
`id`, `alt`, `children` and `fallback` typed (a component of a type the reader does not know,
which the parse keeps as `type`, `id`, `alt`, `fallback` and `children` and drops the rest of;
[opaque components](view.md#opaque-components-a-type-this-version-does-not-know)). So the schema
alone refuses a malformed core component; it still allows the open branch's other props, which
only the parse drops, and the bounds are `validateWireView`'s.
The same holds for the JSON a view carries: an action's `payload`, an invocation's `payload` and
`values` and a view's `data` are described by their input, which is unconstrained, because the size
and the 32 levels of depth are checked before the recursive parse (`isJsonWithinBounds`); a reader
in another language takes them from [the view catalogue](view.md#the-bounds). An invocation's
`values` are keyed by field names and a `choice` submits `{ selected: [...] }` (`CHOICE_VALUES_KEY`).
JSON Schema cannot say what a refinement says, so a client that is not TypeScript reads the
shapes, patterns and caps from it and takes the rest from the zod schemas and this page: the
state, end and outcome of a node agreeing; a snapshot's links; a request's duplicates, `snapshot`
and `approvals` rules and its caps by channel; and the reserved extension names.

- **A node** (`node/`, `NodeInfo`): one unit of work, a union by `kind`. `agent`, `command` and
  `service` are built in; a kind an extension adds is `<extension>.<name>` and carries a versioned
  `data` (at most `MAX_EXTENSION_DATA_BYTES`) and a plain-text `text` fallback, so a reader that
  does not know the kind still shows it; a node kind cannot name `agent`, `command`, `service`
  or `tree` as its extension (the manifest does not refuse those names yet). The common fields are
  an id (lowercase, and never `tree`), a parent, a title, a state, a status text, times and the
  tool call that spawned it. A title and a status text are one line of plain text with a cap,
  refusing what the terminal escapes, newline and tab included, and text that draws as nothing;
  a look-alike title is accepted, so a title is never an identity. A command's or service's
  `command`, `description`, reason, `output` (the runtime's preview size, held equal by a test
  there) and error each have a cap, as `data` and `text` do, and whoever builds a node's body for
  the wire shortens a longer one (the node registry holds a node's title and status, and shortens
  those). Its state is one of the `node` machine in `STATUS_TABLE`:
  `running`, `idle` (an agent only), `completed`, `failed`, `cancelled` and `lost`. The node is not
  its own parent, and its state, end time and an agent's last outcome agree; an outcome becomes a
  state by `NODE_STATE_OF_OUTCOME`: `interrupted` is `cancelled`, and the three limits are
  `failed`.
- **A channel** (`channel/`): the entries of one node's channel, and the conversation's `tree`
  channel, in one envelope of `channel`, `cursor`, `at`, an optional `order` and `type`. `order` is a durable
  entry's place in its conversation's write order, a merge key and never a cursor; an entry stored
  before it existed has none (`compareEntryOrder` sorts a log that mixes both). A cursor is opaque text: `s`
  and a position for a channel that numbers its entries, `b` and a byte offset for the output of
  a command or a service, at most fifteen digits. A channel starts with an `opened` entry and ends
  with a `closed` one; `channelLogSchema` checks that the entries of one channel have that shape
  (opened first, closed once and last, one cursor kind, no gap in a sequence, no step back in
  bytes). The log is not bounded: it has no length cap, its entries keep any extra field, and only
  a type name is capped, so whoever feeds it bounds the input. `ChannelEntry` is every entry a
  node's channel holds: `opened`, `closed` and an agent's `updated` (the node as it is now,
  numbered after `opened`, never a command's), `run_started`, the loop's `event` (or
  `event_omitted` for one too large to store), a command's or service's `output` (made by the
  subscription, not stored), and the `item` entry, one completed item (see
  [the item lifecycle](#the-item-lifecycle) and
  [the wire model](wire-model.md#agent-channels): an agent channel the harness writes holds it in
  place of the events the items replace, and says so with `format` on its `opened` entry; a
  channel without `format` is the earlier form, which older releases wrote). An item
  too large for an entry is stored with what is large left out and marked omitted; a launched
  task, which has nothing to leave out, is stored with its `info.output`, `command`, `error`,
  `description` and `reason` (and its output log's) cut to previews, so the item is never refused
  for its size. A value JSON cannot hold in a result or an input is left out like a large one. Only
  an item the schema refuses is not stored.
- **The tree channel** (`tree/`): its entries are numbered. `node_opened`, `node_updated` and
  `node_closed` carry a node; `approval_requested`, `approval_resolved` and `approval_cancelled`
  carry the node that asked; the queue's changes, a storage failure and an extension's event are
  the conversation's own. An agent node carries `sessionId`, the session it runs as and the link
  to that session's stored history; it is optional because absence means something: the node was
  stored before the id was written, and a reopen restores its sub-agent as lost. `session_released`
  records that a session (named by that id, with its parent's and its start time) was released; it
  changes no node, so `applyTreeEntry` ignores it and a snapshot does not hold it, and a reopen
  reads it from the entries. Both are additive on the 0.1.0 line, which is not frozen: a client
  that skips an entry type it does not know skips the release, and a release that predates the
  entry cannot go on from a stored tree that holds one. `prompt_started` and `prompt_refused` carry the message id the line was
  accepted with, and `queue_changed` the ids of the lines a client's edit dropped, the same
  definitions as `QueueChanged`, `PromptStarted` and `PromptRefused` of `queue/`, which build
  them. A snapshot is
  every node (an ended one included) and every waiting approval, with the cursor to continue
  from, and refuses a node twice, a parent that is not in it, parents in a circle, an approval
  twice or from a node that is not in it, and more than `MAX_TREE_NODES` nodes or as many
  approvals (the node registry refuses a node past the first bound, and the approval registry a
  request past the second). A
  snapshot at its bounds is still a large document, which the server counts against what a
  conversation's subscriptions may hold. `applyTreeEntry` keeps the nodes within `MAX_TREE_NODES` by
  dropping the oldest ended one nothing hangs from.
- **The usage channel** (`usage/`): what the conversation's model calls have used, per node and in
  total, counted once by the backend. Its one entry besides its opening and closing is `node_usage`:
  a node's figures (calls, tokens with the cache tokens apart, the estimated cost, calls with no
  price or no tokens, `incomplete`, an agent's `context`) and the total **as they now are**, never
  what was added, so a client replaces what it holds and an entry told twice does no harm; `evicted`
  lists the records dropped to keep within `MAX_TREE_NODES`, whose calls stay in the total, and the
  channel's opening says with `earlierUncounted` that the conversation had used calls it did not
  count (it was kept before the channel), which makes the total `incomplete` from the start. A
  snapshot is the total and each node once. `applyUsageEntry` is the one rule from entries to usage,
  as `applyTreeEntry` is for the tree. `GET /conversations/{id}/usage` answers the snapshot.
- **The views channel** (`views/`): what a UI draws as keyed, owned trees of catalogue components
  ([the view catalogue](view.md)), as state a late client can start from. Its entries are
  `view_put` (a view whole, with its `rev` and the `order` that fixes its place), `view_patch` (up
  to 50 `replace`, `append` and `remove` operations by component id, applied only on the revision
  after the one held) and `view_removed` (`removed`, `expired`, `owner-stopped`, `conversation-closed`), and its
  `opened` carries the catalogue version. A `root` is parsed by `validateView` (size, depth, count,
  unique ids) before the component schema, a `data` by its size and depth before any recursive
  parse, and an entry is at most `MAX_CHANNEL_ENTRY_CHARS` (a writer admits a change only when the
  put of the view it makes fits with margin, root and `data` together). A
  snapshot is every live view (at most 256) with its `placedAt`, the `order` of its first put.
  `applyViewEntry` is the one rule from entries to views: it checks the result of a put or a patch
  against the bounds and answers a refusal (a code, a path, whether to resync, never a value)
  instead of throwing. [The wire model](wire-model.md#the-views-channel) has the rules.
- **The conversation's own channels** (`CONVERSATION_CHANNEL_NAMES`: `tree`, `usage`, `views`): each is named
  by a fixed word that no node may have and no extension may take, numbers its entries, and has a
  snapshot. `isConversationChannel` says whether a name is one, and `conversationEntrySchema(name)`
  is the schema of its entries.
- **A subscription** (`subscription/`, `SubscribeRequest`): `{ subscriptions: [{ channel, from }],
approvals? }`. `from` is `start`, `now`, `snapshot` (a channel of the conversation itself only),
  `tail:<n>` or a cursor. The request holds at most `MAX_SUBSCRIPTIONS` channels, none twice, a
  `tail` of at most `MAX_TAIL_BYTES` (the output store's read bound) and at most `MAX_TAIL` entries
  on a channel of the conversation itself, and `approvals` only with the tree channel. A cursor the
  log cannot start at is `cursor_out_of_range`, which only the server can tell. What a frame of its
  stream holds is `SubscribeFrame`, one of six: an entry of a channel (event `entry`, a node's or
  one of the conversation's own; the envelope carries its own channel and cursor),
  `ChannelHeadFrame` (event `head`: where a channel stood when a subscription at `now` opened),
  `ChannelReplayedFrame` (event `replayed`: where the replay of a channel ended, with the cursor of
  the last entry replayed, sent after the history of a subscription from `start`, a cursor or a
  tail),
  `ChannelEndFrame` (event `end`: that channel ended, as `completed`, `cut_off` or `failed`, with the
  last cursor delivered), or a snapshot (`TreeSnapshot`, `UsageSnapshot` or `ViewsSnapshot`, event `snapshot`: the
  view as it stands, sent first for `from: snapshot`), or `LiveFrame` (event `live`: what an item
  says as it happens, with no cursor; the host sends it for an agent channel it writes). A frame
  has no `id`. `applyTreeEntry`
  (`tree/`), `applyUsageEntry` (`usage/`) and `applyViewEntry` (`views/`) are the rules from entries to a view: a snapshot
  followed by the entries after its cursor gives the view of every entry from the start, so a
  client folds both the same way.
- **A command** (`node-command/`): `MessageNodeRequest` is the text sent to an agent node, whose
  sender is the caller. `PromptSent` is the answer to a prompt sent: the node that carries the run
  and, for a prompt that started, the id of its user message; it is the answer of
  `POST …/prompts`. A command to a node that ended, was released, or is a node of an earlier life
  of a reopened conversation is `node_ended`. Cancelling a node has no body and is answered with
  `CancelNodeResponse`, `{ ended }`: whether its process had exited within the server's wait of 10
  seconds (always false for the main agent, which is only signalled). It answered `204` with
  nothing before; a body on a route that had none is not a wire break the version guide
  ("Version") counts: the line is not frozen and nothing is published, and a client that only
  checks for success reads it as before, so the protocol version does not change.
- **Deleting a kept conversation** (`DELETE /stored-conversations/{id}`) answers `204` with no
  body. A conversation that is live or being reopened is refused with the error code
  `conversation_live`; one nothing keeps, a second delete included, is `not_found`. A new route and
  a new error code are additions, not a wire break: a client built before them never calls the
  route, so the protocol version does not change.
- **Renaming a kept conversation** (`PUT /stored-conversations/{id}/title`) takes the body of
  `PUT /conversations/{id}/title` (`RenameConversationRequest`, one schema for both) and answers
  `204`. A conversation that is live, being reopened or being closed is refused with
  `conversation_live` (a live one is renamed through the live route); one nothing keeps is
  `not_found`. It is a new route, so the protocol version does not change.
- **Migrating a kept conversation** (`POST /stored-conversations/{id}/migrate`) gives a
  conversation stored before the channel layout its channels and changes nothing else (it is not
  reopened; its `updatedAt` and every file but `channels/` stay). It answers
  `MigrateStoredResponse`, `{ outcome, reason? }`: `migrated`, `has_channels`,
  `nothing_to_migrate` or `failed`, where `reason` is a closed code and never a message, a path or
  any text of the conversation. A failure leaves no channels, so the next call tries again. A
  conversation that is live or being reopened is refused with `conversation_live`; one nothing
  keeps is `not_found`. A call while a migration of that conversation runs joins it and gets its
  answer, which a client uses to ask again when its own wait for the response ran out.
  `GET /stored-conversations/{id}/migrate` answers `MigrationStatus` and changes nothing:
  `{ state: 'idle' }`, or `{ state: 'running', phase, done, total? }` with `phase` `planning`
  (no `total`) and then `writing`, where `done` of `total` counts channels written whole. Both are
  new routes, so the protocol version does not change.

## Version

There is one version: the `version` field of `@sheavly/protocol`'s `package.json`, a semantic
version (`major.minor.patch`, optionally `-prerelease`, never `+build`). It is the protocol
version (`PROTOCOL_VERSION`), `contractVersion` (a string) in `contract.schema.json` and
`info.version` in `openapi.json`. Every number, a numeric prerelease identifier included, is at
most 2^53-1 (a larger one would lose precision when compared), and the generated schemas of
`ProtocolVersion` and `ServerVersion` carry the shape as a `pattern`.

- **Compatible** means the same breaking line: the same major from 1.0.0, the same major and
  minor while the major is 0. Any patch is compatible, and a prerelease identifier does not change
  the line. `isCompatible` says it; `checkProtocolVersion` names both versions, says which side is
  older by semver precedence (a prerelease is lower than its release) and gives one action:
  update and restart the server, or update this client.
- **A wire-breaking change is a major bump** (a minor bump while below 1.0.0), written in its
  changeset: a change a client or server of the previous version, or a stored conversation,
  cannot read. Adding an optional field is not breaking, and consumers must tolerate unknown
  optional fields. The one exception today is a strict object (`runningTaskSchema`), which an older
  schema rejects once it carries the optional `nodeId` or `groupNode`; the line is unpublished and
  every client of this repository moves together, so the version does not change for it. Nothing
  yet checks that a breaking change was bumped as one; the changeset is where it is said.
- **How the code gets it.** `src/version/protocol-version.constants.ts` is generated. Running
  `npm run schema -w @sheavly/protocol` writes it from `package.json` together with the two JSON
  files, so nothing reads a file at run time and it works in a browser. Never edit it, and rerun
  the command after `changeset version`. A test fails when the constant, `contractVersion` or `info.version`
  differs from `package.json`.
- **The server reports it.** `GET /health` answers `{ status: 'ok', serverVersion,
protocolVersion }` and `QUERY /handshake` answers `{ protocolVersion, proof }`, both without a
  token (see "The handshake proof" below). `serverVersion` is the backend's own package version,
  a different number from the protocol's. The client's `verifyServer` compares them.

The harness reads only data written under the current contract: a field is optional only when
absence means something (the first checkpoint's `incorporated`, an ungrouped task's `reason`, a
message a caller wrote without `at`), never so that older data still parses. A field that stopped
being optional drops the data that lacks it, with no compatibility reader;
`required-fields.test.ts` pins the fields that were once optional.

**Historical: the wire model is a wire-breaking change** ([wire-model.md](wire-model.md), decided
with the rework). The removal of the stream's types (`StreamEntry` and the session, task, approval and
queue updates) from the contract is no version bump either: the line is unpublished and not frozen.
The paragraph below records how the model was versioned. It replaces the combined stream, the session and task updates, `QUERY .../stream` with
`Last-Event-ID`, and how a task is addressed, so a client or server of the previous version cannot
read it and a stored conversation's stream does not parse under it. It lands over many pull
requests (#422 to #437), so it is marked here once, not in each. The schemas came with #422,
which took the version bump: `0.0.0` to `0.1.0`, a minor bump because the protocol is below
1.0.0. A server and a client from before it are not compatible (the minor differs), so each
refuses the other until the older side is updated and restarted. The route that served the combined
stream is removed by the cleanup, with no second bump: the bump marks the break the model
makes, which the issues that follow complete, and the route's removal is one of them. The
combined stream's types were dropped from the contract afterwards, with no bump either. The item model on agent channels
([the item lifecycle](#the-item-lifecycle)) is part of this break and has no second bump: its
change to what a channel stores is a stored-data change, which a migration moves when a
conversation is first opened. The protocol is not frozen until the model is built (decision 9 of
#438), and nothing is published. An entry type added to the tree channel while the line is not
frozen is not a version bump: a client skips an entry type it does not know, and a build from
before that rule cannot read a replay that holds one (`server_restarted`, in
[a restart](wire-model.md#a-restart)). The same holds for a frame type added to the subscribe
stream: the `replayed` frame (the end of a channel's replay) is no version bump, a client with the
skip rule ignores it, and a build from before the rule cannot read a stream that holds it. There is no compatibility reader, as above: a one-time migration
of a stored conversation, when it is first opened (#437 for the layout, and the one that moves a
channel of the earlier form to the item form), is not one. This repository has no `.changeset` yet; when it has, the change is written in its
changeset. Every workspace that depends on the protocol names the new version (`^0.1.0`), since a
caret range on `0.0.x` matches only that one version.

## The handshake proof

`handshakeProof({ token, nonce, instanceId, protocolVersion })` proves, without sending the
token, that a server holds it and is a given instance. It is HMAC-SHA256 keyed with the token's
UTF-8 bytes (WebCrypto, no `node:crypto`), as unpadded base64url (43 characters), over

```
u32be(len(nonce)) ‖ nonce ‖ u32be(len(instanceId)) ‖ instanceId ‖ u32be(len(version)) ‖ version
```

Every field is UTF-8 and the length is its byte length, so one field can't run into the next; the
version is the semver string. `verifyHandshakeProof` compares with `crypto.subtle.verify`, never
`===`. A nonce is unpadded base64url of 22 to 86 characters and `newNonce()` makes one of 43 (32
random bytes); a client uses a fresh nonce for every verification. An instance id is 43 characters
of unpadded base64url. The proof holds neither the token nor the instance id. Test vector: token
`correct horse battery staple 0123456789`, nonce `bm9uY2Utbm9uY2Utbm9uY2U`, instance id
`BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc` (32 bytes of 7) and version `1.2.3` give
`Gzh_iELlcEtc-sPEPch9JIe8tn02F4_W_kqRpbUFAz0`. The functions do no I/O: the caller validates the
fields (no empty or oversized field) first. An empty token is the one input they check
themselves: both throw `HandshakeTokenError` (an empty key is no secret). A proof is accepted
only in its canonical encoding (the last character's unused bits are zero), so a proof has
exactly one text.

`QUERY /handshake` takes `{ nonce }` (the nonce goes in the body, so it stays out of URLs and
logs) and answers `{ protocolVersion, proof }`; a nonce outside the bounds above is a `400` that
does not repeat it. The server keeps no state for it: it answers any valid nonce, so a client
that reuses a nonce can be replayed. The instance id is made once per server start, is returned by
no route, and also keeps the proof from being a way to guess the token offline, but only while the
instance id stays unleaked: whoever learns it can test guesses of a weak token against a recorded
nonce and proof. A strong random token is the defence that does not depend on the id.

## The discovery file

`discovery/` defines the file a running server writes so a client on the same machine can find it:
`{ formatVersion, url, token, instanceId, pid, serverVersion, protocolVersion }`, in a file named
`DISCOVERY_FILE_NAME` (`server.json`) that a reader takes at most `DISCOVERY_MAX_BYTES` (4096) of.
It is a contract between the server that writes it and the clients that read it, not an HTTP
route: it is not in `API_ROUTES`, `contract.schema.json` or `openapi.json`. `discoveryFileSchema` is
strict. The URL is `http:` or `https:` with no login in it, at most 2048 characters, and the token
is 32 to 512 characters, both plain visible ASCII with no `"` or `\` (checked on the text as
written, so a tab or a space is refused and never quietly dropped), and each version is at most
64 characters, so a valid file always fits the reader's cap. A loopback host is not required.
`formatVersion` (`DISCOVERY_FORMAT_VERSION`, 1) is
the layout of this file and changes on its own, apart from the protocol version.
`peekFormatVersion` reads only that number, so a reader can tell a newer format
(`{ status: 'newer', formatVersion }`) from a broken file (`unreadable`) before validating in full.
Validation errors name fields, never values, so the token does not reach a log through them.

The backend writes the file when it is always on, and the `sheavly` command reads it to find a
running server. This module only defines it.

## The item lifecycle

An agent's reply is told as **items**, each with an id and a lifecycle, and a UI draws a reply from
them: it never has to match a result to a call, or put events back in an order.

**Three kinds.** A `message` item is a run of the model's text, a `reasoning` item is the model's
reasoning (with the opaque state that has to be sent back to the model), and a `tool_call` item is
a call and what became of it, **with its result inside it** (or, for a call that launched a node,
the task and the node's id, `task.nodeId`, in place of a result). An item says how it ended
(`reason`): `completed`, `interrupted` (the run was stopped by the user, or the connection was
lost, while it was in progress) or `failed` (the run was stopped by a failure, or the model said
the context window was exceeded). A message cut by a stop keeps the text it had. A tool that was
stopped before it settled completes with the placeholder result the history holds for every call,
`isError` set, and the `reason` says which stop it was.

**Started, delta, completed.** `ItemEvent` is what an item says as it happens: `item_started` (the
item's id and kind, and for a tool call its header: `callId`, `name`, `description` and `turn`,
never its `input`), `item_delta` (a message's text added, with `offset`, the UTF-16 code units of
the item's text before it) and `item_completed` (the whole item). A reasoning item is born whole:
it starts and completes at once. `ItemEvent` is a union of its own, not a member of `AgentEvent`:
no loop event or hook is an item.

**The loop makes the items, from the order of the chunks it sees.** No adapter marks where an item
starts or ends. A message starts with the first text of a model call and completes when a
reasoning or tool call chunk follows it, at the cap (below), or when the model call is over; a
reasoning item is its chunk; a tool call starts when its chunk arrives and completes when its tool
settles. `reasoning_activity` and `model_connection` are not content: they end nothing and start no
item, so text on either side of one is one message. The ids are minted by the loop, a lowercase
UUID (`ItemId`) made when the item starts and unique in the conversation, never the provider's: a
provider's call id repeats (it is seen in every turn) and has no bound. A tool item carries the
provider's call id as `callId`, a hint that joins it to the history, at most 200 characters and
left out when empty or longer, never cut.

**A tool item starts before its call enters the history and completes when its tool settles**, not
when the loop releases the result, so a UI sees a fast tool's result while the model still streams.
The loop completes every item of a run before the run's `done`, one stopped by the end of the run
included, so the loop tells no item after its run's `done`. A channel whose write failed ends
without its last items, so a client still ignores an item frame for an item it has drawn as
complete. Items are told beside the loop's
events (no `seq`), and each is told at the moment
it happens, in the order the loop made them.

**What the live frame and the snapshot say.** The host sends an agent channel's items as `live`
frames (`LiveFrame`: `item_started` and `item_delta`), which have no cursor and no frame id, so a
client's progress for the channel neither moves nor drops one and a resume by cursor never replays
one. A message's deltas are coalesced in a 50 ms window, so a client sees about twenty frames a
second, not one for each token. A completed item is not a live frame: it is the stored entry.
Every subscription start of an agent channel, a resume by cursor included, is told **the items in
progress** after the stored history: each one's `item_started` and, for a message with text, one
`item_delta` at offset 0 carrying the text so far. At most one message is open for an agent and at
most 64 tool items are tracked; one past that is told only when it completes.

**What an agent channel stores.** One `item` entry for each completed item, under the channel's own
cursor and with the `messageId` of the prompt it answers, in the order the items completed (a
message before the `usage` of its call, a tool before the `turn_end` of its turn when it settles
first). It stores no `text_delta`, `reasoning`, `tool_call_started`, `tool_batch`, `tool_result` or
`task_running` event: an item holds what they said. Every other loop event stays an `event` entry
(`usage`, `turn_end`, `done`, `run_state`, `reasoning_activity`, `model_connection`, the notices,
`context_added`, `message_received`, `task_completed`, `run_failed` and the rest), as do `run_started`
and the node's `updated` and `closed`. **What is only live** is a message's text as it streams and a
tool's start: a crash loses the reply that was open, and a tool still running when the server
stops leaves no entry. A channel without `format` on its `opened` entry is the earlier form, which
older releases wrote and which stores those events; a stored one is moved to the item form when its
conversation is reopened, and when it cannot be read it is served as it is, so a reader of
channels takes both.

**The bounds.** A message item holds at most 8,192 UTF-16 code units, never cut inside a surrogate
pair: a longer reply is a run of items, each completed at the cap and the next started with the
text that follows. An item that does not fit an entry (64 KiB of JSON) keeps its header and drops
what is large, each marked omitted with its size: a tool item its result and then its input, a
reasoning item its replay state. The header's own fields are cut in the stored form (the name and
the call id to 200 characters, the description to 300). A launched task has no result to drop, so
its `info.output` (the last 2,048 characters) and its `command`, `error`, `description` and
`reason` (the first 1,024 characters each) are cut to previews until the entry fits; the complete
output is the task's output log. A value JSON cannot hold in a result or an input is left out like
a large one. Only an item the schema refuses is not stored, and ends its channel.

**How a UI draws a reply.**

- Key an item by its `id`, never by a call id. A started item opens a row; its deltas grow it; the
  completed item, stored or told, is the whole of it. A UI that can update a row sets it from the
  item; one that cannot (a terminal) only adds what it has not written, since text only grows.
- Apply a delta by its `offset`, by what you have written of that item: drop it when it is wholly
  written already, take the part past what you have when it starts inside it, and write it whole
  when it starts at the end. A snapshot's delta (offset 0, all the text so far) and a repeated one
  are then harmless. A delta whose `offset` is past what you have is a gap: write nothing for it, and
  the completed item, which holds the whole text, fills it in. A frame told after its item
  completed, or an item completed twice, is not drawn again.
- A tool call is one row with its result: draw it when it completes, or from its start if you show
  progress. The order of completion is the order the tools settled, which is not the order they
  started, and a reasoning item may come last in a reply. A line such as "N tools in parallel"
  counts the tool items started with the same `turn` and is a live decoration: a stored log has
  the items in settle order and cannot draw it.
- Every free-text field of an item is text of a model, a provider or a tool, so untrusted: a
  message, reasoning text, a tool's `name`, `description` and `input`, a result, and a launched
  task's `command`, `output` and `error`. Escape control characters and escape sequences before
  any of it reaches a screen, so that a terminal sequence in it (a title, a clipboard write, a
  hyperlink) is shown as text and never run.

**The events the items replace are still sent.** The loop still publishes `text_delta`,
`reasoning`, `tool_call_started`, `tool_batch`, `tool_result` and `task_running` to the run feed,
the hooks, the replay and the workbook, and a reader of them works as it did: `tool_call_started` comes when the model asks for a call, `tool_batch` lists the
turn's calls in the order the model made them, and each call's `tool_result` (or `task_running`) is
released only after the turn ended, in the order the tools finished, which is **not** call order, so
such a reader matches a result to its call by `call.id`. The history (`done.messages`,
`GET /messages`) keeps the results in call order, which is what the model is sent next.
`event-order.test.ts` and `parallel.test.ts` in the loop pin both orders. An agent channel does
not hold them: an item holds what they said.

A `task_running` event carries `nodeId`, the node the call launched (a command, a service or the
agent node of a sub-agent), next to the task's `TaskInfo`; the tool item holds the same as
`task.nodeId`. The child does not exist when the call starts, so a front end joins the parent's card
to the child's channel with it. Every event the loop sends has it; it is optional in the schema only
so that a conversation stored before it existed still reads. A reader treats the id as a hint for
linking a card to a channel, and checks it against the node tree before acting on it. A
sub-agent's `TaskInfo` also carries `agentSessionId`, the session it runs, which is checked the
same way. Every `TaskInfo` may carry `nodeId`, the node the task is (optional: a snapshot stored
before it has none). Adding these optional fields is not a wire break, so the protocol version
does not change.

## Reasoning activity

`reasoning_activity` (`{ active: boolean }`) says live that the model started or stopped
reasoning, as its provider could observe it. It is separate from `reasoning`, which carries
opaque replay state late and stays in history. The activity event carries no reasoning content
(its schema is strict, so an extra field is rejected), is never stored in history, and arrives
only as transitions. A provider that cannot observe reasoning sends none, so a UI keeps its
generic busy state rather than claiming the model thinks.

## Model connection

`model_connection` (`{ connection }`) says live that a model call cannot reach its provider. The
`connection` is one of three states: `offline` (this machine has no connection, so the call waits
for it, with the last `error`), `provider_unreachable` (the connection works and the provider does
not answer: the retry about to be made as `attempt` of `retries`, with the `error`) and `restored`
(the call got through; it ends either state). It is sent before anything of the reply it belongs
to, `offline` once however long the wait, and is never stored in history. A UI shows the state
until `restored`, the next event of the run or `done`. A run that gave up ends with `run_failed`
as before, whose error names how long the call waited. A provider that never waits sends none.

## Run state

`run_state` (`{ state: 'working' | 'waiting', groupedTasks: number }`) says live whether the run
is working (the model generates or a tool runs) or held open after its turn for tasks. `waiting`
carries how many running tasks grouped with `await_tasks` it still waits on; with 0, only
ungrouped tasks or services remain and the run is ready for a follow-up, which is queued. A
follow-up queued while `waiting` has grouped tasks stays queued while they run, and starts as the next prompt once the model has finished.
It is sent on every change and never stored in history, so the newest one
is the current state, and a UI of a sub-agent's session reads that session's own. A hold can end
with no closing `working` (the run was aborted or yielded, or only services remain), so `done`
ends the state: a UI treats the run as over when it arrives.

## Storage failure

`storage_failed` (`{ error: string }`) says live that the conversation could not be stored: a
channel, history or index write failed. It is sent once when writes start failing (not per write, and
not for a retry that fails again), under the main session, and again only after storage was healthy
in between. It never ends a run: the prompt carries on. When the history or index write failed, the
conversation refuses its next prompt with `storage_failed` unless a retry (`recover`) has stored
what was lost. `error` names the file or conversation and never what it holds. It is not history and
not model input. A UI shows it and does not treat the run as over: `done` still ends the run.

A failure to store a channel (a node's, the tree's or usage) is announced as `storage_failed` too,
once for one cause however many channels it breaks. The run in progress ends as it would and the
conversation takes its next prompt: there is nothing to `recover`, since a writer that failed takes
no more entries (that channel reads as lost) until a reopen starts new writers. A channel that
cannot be closed when a conversation is reopened is announced and left as it was; the conversation
still reopens.

## Harness notices

`HarnessNotice` (`@sheavly/protocol/notice/notice.types`) is defined by `harnessNoticeSchema` in
the same module's validator. A `harness_notice` event carries it before the model call; the loop
and the agent channel's event entry expose the same payload, including session attribution and
sequence order. It is also named in the generated JSON Schema and OpenAPI documents for non-TypeScript UIs.

The first kind, `context-usage`, carries `context.window` and/or `context.used`. At least one
count must be known. Used tokens are nonnegative whole numbers; the window is a positive whole
number within the model contract's bound. Zero usage and usage exceeding capacity are valid.

`output-continuation` carries a positive integer `attempt` and optional positive integer
`maxAttempts`. An absent maximum means recovery is not capped by a continuation allowance. An
optional `reason` says why the reply stopped: `output_limit` (also when absent) or `connection`,
a lost connection to the provider, which has its own count (`attempt` is the loss's number) and
spends none of the output limit's allowance. Context and recovery notices each have their own ordered `harness_notice` event before the call.
There is no separate continuation event: a log holding the old `output_continuation` entry no longer parses.

`running-tasks` carries a bounded live snapshot: `{ kind: 'running-tasks', tasks, total, omitted }`.
Each task is `{ id: TaskId, nodeId?: NodeId, title, reason, startedAt, group?: TaskId,
groupNode?: NodeId }`; `nodeId` and `groupNode` are the nodes of the task and of the group's first
member, which the model is shown instead of the task ids (an older snapshot has none); `startedAt` is epoch
milliseconds and `reason` is calling-agent-authored data. `group` is a scalar stable identifier:
the first member ID requested when forming the delivery group, not an array of member IDs. Runtime
supplies it; the first member need not be present in this bounded snapshot.

The literal limits in `notice/notice.constants.ts` are `MAX_RUNNING_TASKS` (10),
`MAX_RUNNING_TASK_TITLE_CHARS` (200) and `MAX_RUNNING_TASK_REASON_CHARS` (1000). The task array
must be nonempty. Empty titles and reasons remain valid, matching existing registry text semantics;
IDs retain the existing `TaskId` brand semantics. Titles and reasons are bounded in JavaScript
string characters (UTF-16 code units). `total` and `omitted` are nonnegative integers, and parsing rejects
`total !== tasks.length + omitted`. Task entries and the snapshot reject unknown fields, including
commands and output. `RunningTask` and `RunningTasksNotice` are inferred protocol types. The count
equality is enforced by zod parsing; standard generated JSON Schema describes the field bounds
but cannot express this cross-field arithmetic invariant.

`id` and `group` are wire-only: the model reads the node (`nodeId`, `groupNode`). Consumers must
tolerate unknown optional fields. `runningTaskSchema` is a closed (strict) object, so a consumer
built from an older schema rejects a notice that carries the new optional `nodeId` or
`groupNode`. That is accepted: the line is unpublished and every client of this repository moves
together, which is why the version does not change. An old stored `agent-report`,
`task-finished` or running task without `nodeId` renders without an id; that is the limit for old
histories.

Every kind has a lifetime, declared once in `NOTICE_LIFETIMES` (`notice/notice.constants.ts`); the
formatter, history, the loop and the channel writers read it through `isPersistentNotice` and
`noticeLifetime`, never by listing kinds. Adding a kind is its schema plus one registry entry
(typecheck fails without it, and `NOTICE_SAMPLES` in `@sheavly/testing` needs a sample, which runs
the new kind through the formatter, history and channel tests). The three above are **transient**: sent beside the history on one model
call and never stored, because context and running-task snapshots become stale on the next call
and a continuation's partial reply is already in history. **Persistent** kinds are facts the model has to remember, so
they are also stored in history as a `notice` entry (`NoticeMessage`, in `history/`: `{ role:
'notice', notice, at }`), and the same payload is carried by the `harness_notice` event. A UI can
read it from either and decides whether and how to show it.

- `agent-report`: a sub-agent finished. `agent` is its `AgentInfo` snapshot (id, title, parent,
  root, depth, model, last reported status, times), `taskId` the background task it ran as,
  `nodeId` the node of the sub-agent, which the model addresses it by (absent from an older report),
  `outcome` how it ended (`RunOutcome`) and `report` what it wrote, whole and unbounded.
- `task-finished`: a background task finished. `task` is its `TaskInfo`, whose `output` is still
  the bounded preview. A sub-agent that failed or was stopped has no report, so this is its notice,
  and `task.agentSessionId` names the agent it ran, so that notice can be tied to its agent without
  the tool call id, which a provider repeats.
- `tasks-finished`: one completion delivery, with an agent-authored `reason` string and a nonempty
  ordered `notices` array of `agent-report` and/or `task-finished` snapshots. Nested groups and
  transient notices are rejected. The reason is retained as data, not a model instruction; reports
  remain whole and task outputs remain the existing bounded previews.

All three completion kinds carry `context: TaskCompletionContext`, defined by
`taskCompletionContextSchema` in `notice/notice.validator.ts` and inferred in `notice/notice.types.ts`:

- `reason`: the completion's reason as data, not instructions.
- `startedAt`: epoch milliseconds, using `timestampSchema`.
- `durationMs`: nonnegative elapsed milliseconds (not restricted to whole numbers).
- `userMessagesSinceStart`: a nonnegative integer count of user messages since launch.
- Optional `callId`: the originating tool call, when known.

The `context` field is required on all three: the loop supplies it on every individual notice
and every group, and a report written when a conversation is reopened carries one too. Each
member of a group retains its own context alongside the group's. `TaskInfo.reason` separately
retains the explicit `await_tasks` reason on every grouped task, including tasks that settled
before grouping. It is absent for ungrouped tasks; when there is no explicit wait reason, the loop
uses the task's description for completion context rather than changing the task's launch
semantics.

A persistent notice is a snapshot at the moment it was written. Live state comes from the channels,
and a UI joins the two by session or task id. `history/` sits above `message/`,
`session/` and `task/` because an entry that carries their data would otherwise make `message/`
import them back.

Notice payloads are structured facts, not model prose, colors, widgets or display directives.
A UI can show a percentage, a warning, its own visualization, or nothing, without parsing an
assistant message or importing provider code. Model handling guidance belongs to the core
formatter, not the wire payload. Adding a notice kind extends this shared schema rather than
introducing a separate model-only or UI-only shape.

## Extension events and notices

An extension's own output is an **open envelope inside the closed union**. `extension_event`
(`{ type, extension, kind, version, data, text }`) is one more member of the event union, and
`extension-notice` (`{ kind, extension, topic, version, data, text }`) one more persistent notice
kind (`NOTICE_LIFETIMES`: persistent, so it is also stored in history and a client cannot send
one). The union stays closed in `type` (the notice's `kind`), but the event's `kind` and the
notice's `topic` are any `<extension>.<name>`, so a reader that does not know one still parses it
and shows `text` (or skips it).

- `extension` is the kebab extension name; `kind`/`topic` must start with `<extension>.`, checked
  by a refinement on the object. `version` is a positive integer, the version of the sender's
  `data` shape.
- `data` is any JSON value (`JsonValue`) that the sender's own schema checked; the protocol does
  not look inside. `text` is a non-empty plain-text fallback.
- Caps, in `extension/extension.constants.ts`: `text` at most `MAX_EXTENSION_TEXT_CHARS` (2000)
  characters, and `data` at most `MAX_EXTENSION_DATA_BYTES` (16384) bytes once serialized as JSON.
- An extension event is live data for a UI, never model input, and is published outside any run
  with its own `seq` 0 (like `storage_failed`). The workbook numbers steps by `seq`, so it shows
  a second `#0` for such an event: a known cosmetic limit (numbering steps by position would fix
  it; that is not part of this change). Only an extension notice's `text` reaches the
  model, through the core formatter as third-party data; `data` never does.
- The extension name and qualified-name patterns are defined here, and `@sheavly/extension`'s
  manifest validator imports them. `extensionEventSchema` and `extensionNoticeSchema` are
  exported so the extension host checks a finished envelope with the schemas the channels and
  history read it with.

## Extension actions

The closed route table has **one open member** for what an extension serves to a UI:
`POST /conversations/{id}/extensions/{extension}/{action}` (`callExtensionAction`). The typed
routes, and the loop event, notice and channel unions, stay closed and exhaustive; an extension
never adds a route or a union member.

- Its body and its answer are `JsonValue`, any JSON value, because the contract cannot know them:
  the extension declares each action in its `sheavly.json` (`serves.actions`, kebab names) and in
  code (the zod request and response schemas), and the backend validates the body with the first
  and the answer with the second. `openapi.json` documents this one path, not one per action, and
  is still generated from `API_ROUTES`.
- It is a conversation's route: an extension is activated once per conversation, so the action
  runs against that conversation's instance. The conversation id is a lowercase UUID; the two names
  are lowercase kebab names, and anything else is `not_found`, never normalised.
- It is private (bearer token), a `change` (`post`) whose body is held to the same 5 MB bound as
  every JSON body. A body the action's schema refuses is `bad_request`, an unknown extension or
  action `not_found`, and an action that failed, ran past its time or answered off its schema
  `internal` with the fixed message: no new `ServerError` code.
- A client calls it as `client.extension({ id, name }).call(action, body)`. See the backend's
  [API](../../../apps/backend/docs/api.md#extension-actions) and `@sheavly/extension`'s
  [contributions](../../extension/docs/contributions.md#actions).

## What a server accepts and answers

Model-first setup uses `GET /setup/models` (`ModelCatalogResponse`): backend-provided model
identities and their supported hosting routes, with editable defaults and fixed native-model
fields. The model contract accepts optional `identity: { model, family? }` independently of the
profile UUID, adapter definition and credential. Models without that metadata remain valid.
The protocol defines shapes, not a model catalogue or a choice of provider for a run.

`server/` holds the requests and responses of the harness's HTTP API (the backend's routes, and
`@sheavly/client`'s client for them), so both validate with the same schemas; `api/` lists the
routes themselves (`API_ROUTES`), each with its method, path and these schemas. The `Token`
column says whether the route needs the bearer token: every route does (`bearer`) except those
marked `public: true` (`none`), which only identify the server (`GET /health`,
`QUERY /handshake`). A route is private unless it says `public`, and in `openapi.json` a public
operation carries `security: []`:

<!-- routes:start (generated by `npm run schema -w @sheavly/protocol`; do not edit) -->

| Request                                                    | Token  | Body                         | Answer                                          |
| ---------------------------------------------------------- | ------ | ---------------------------- | ----------------------------------------------- |
| `GET /conversations`                                       | bearer | none                         | `ConversationsResponse`                         |
| `POST /conversations`                                      | bearer | `StartConversationRequest`   | `StartConversationResponse`                     |
| `GET /conversations/{id}`                                  | bearer | none                         | `ConversationDetails`                           |
| `DELETE /conversations/{id}`                               | bearer | none                         | nothing (`204`)                                 |
| `PUT /conversations/{id}/model`                            | bearer | `SwitchModelRequest`         | nothing (`204`)                                 |
| `PUT /conversations/{id}/title`                            | bearer | `RenameConversationRequest`  | nothing (`204`)                                 |
| `GET /conversations/{id}/messages`                         | bearer | none                         | `MessagesResponse`                              |
| `QUERY /conversations/{id}/skills`                         | bearer | `SkillsQuery`                | `SkillsResponse`                                |
| `POST /conversations/{id}/prompts`                         | bearer | `SendPromptRequest`          | `PromptSent`                                    |
| `POST /conversations/{id}/yield`                           | bearer | none                         | `YieldPromptResponse`                           |
| `GET /conversations/{id}/queue`                            | bearer | none                         | `QueuedPrompts`                                 |
| `PUT /conversations/{id}/queue`                            | bearer | `QueuedPrompts`              | nothing (`204`)                                 |
| `POST /conversations/{id}/stop`                            | bearer | none                         | nothing (`204`)                                 |
| `POST /conversations/{id}/nodes/{node}/cancel`             | bearer | none                         | `CancelNodeResponse`                            |
| `POST /conversations/{id}/nodes/{node}/messages`           | bearer | `MessageNodeRequest`         | nothing (`204`)                                 |
| `POST /conversations/{id}/approvals/{approval}`            | bearer | `AnswerApprovalRequest`      | nothing (`204`)                                 |
| `QUERY /conversations/{id}/subscribe`                      | bearer | `SubscribeRequest`           | `SubscribeFrame`s (SSE)                         |
| `GET /conversations/{id}/tree`                             | bearer | none                         | `TreeSnapshot`                                  |
| `GET /conversations/{id}/usage`                            | bearer | none                         | `UsageSnapshot`                                 |
| `QUERY /conversations/{id}/history`                        | bearer | `HistoryPageQuery`           | `HistoryPage`                                   |
| `QUERY /stored-conversations`                              | bearer | `StoredConversationsQuery`   | `StoredConversationsResponse`                   |
| `POST /stored-conversations/{id}/reopen`                   | bearer | none                         | `StartConversationResponse`                     |
| `DELETE /stored-conversations/{id}`                        | bearer | none                         | nothing (`204`)                                 |
| `PUT /stored-conversations/{id}/title`                     | bearer | `RenameConversationRequest`  | nothing (`204`)                                 |
| `POST /stored-conversations/{id}/migrate`                  | bearer | none                         | `MigrateStoredResponse`                         |
| `GET /stored-conversations/{id}/migrate`                   | bearer | none                         | `MigrationStatus`                               |
| `POST /conversations/{id}/attachments`                     | bearer | raw bytes (at most 33554432) | `StoredAttachment`                              |
| `GET /conversations/{id}/attachments/{attachment}`         | bearer | none                         | the file’s bytes                                |
| `QUERY /conversations/{id}/live`                           | bearer | `LiveRequest`                | length-prefixed binary `LiveFrameHeader` frames |
| `POST /conversations/{id}/extensions/{extension}/{action}` | bearer | `JsonValue`                  | `JsonValue`                                     |
| `GET /setup`                                               | bearer | none                         | `Setup`                                         |
| `GET /adapters`                                            | bearer | none                         | `AdaptersResponse`                              |
| `GET /setup/models`                                        | bearer | none                         | `ModelCatalogResponse`                          |
| `PUT /terminal-settings`                                   | bearer | `TerminalSettings`           | nothing (`204`)                                 |
| `GET /profiles/{profile}`                                  | bearer | none                         | `ProfileSetup`                                  |
| `PUT /profiles/{profile}`                                  | bearer | `PutProfileRequest`          | nothing (`204`)                                 |
| `DELETE /profiles/{profile}`                               | bearer | none                         | nothing (`204`)                                 |
| `QUERY /profiles/{profile}/models`                         | bearer | `ModelsQuery`                | `ModelsResponse`                                |
| `GET /profiles/{profile}/models/{model}`                   | bearer | none                         | `SetupModel`                                    |
| `PUT /profiles/{profile}/models/{model}`                   | bearer | `PutModelRequest`            | nothing (`204`)                                 |
| `DELETE /profiles/{profile}/models/{model}`                | bearer | none                         | nothing (`204`)                                 |
| `PUT /profiles/{profile}/credentials/{model}`              | bearer | `PutCredentialRequest`       | nothing (`204`)                                 |
| `DELETE /profiles/{profile}/credentials/{model}`           | bearer | none                         | nothing (`204`)                                 |
| `POST /profiles/{profile}/credentials/{model}/check`       | bearer | none                         | `KeyCheck`                                      |
| `PUT /default-profile`                                     | bearer | `SetDefaultProfileRequest`   | nothing (`204`)                                 |
| `QUERY /workspace-profiles`                                | bearer | `WorkspaceRequest`           | `WorkspaceProfile`                              |
| `PUT /workspace-profiles`                                  | bearer | `BindWorkspaceRequest`       | nothing (`204`)                                 |
| `POST /workspace-profiles/unbind`                          | bearer | `WorkspaceRequest`           | nothing (`204`)                                 |
| `QUERY /trusted-workspaces`                                | bearer | `TrustedWorkspacesQuery`     | `TrustedWorkspacesResponse`                     |
| `POST /trusted-workspaces`                                 | bearer | `WorkspaceRequest`           | nothing (`204`)                                 |
| `POST /trusted-workspaces/revoke`                          | bearer | `WorkspaceRequest`           | nothing (`204`)                                 |
| `QUERY /permissions`                                       | bearer | `WorkspaceRequest`           | `WorkspacePermissions`                          |
| `PUT /permissions/mode`                                    | bearer | `SetPermissionModeRequest`   | nothing (`204`)                                 |
| `POST /permissions/allow`                                  | bearer | `AllowEntryRequest`          | nothing (`204`)                                 |
| `POST /permissions/revoke`                                 | bearer | `AllowEntryRequest`          | nothing (`204`)                                 |
| `GET /health`                                              | none   | none                         | `HealthResponse`                                |
| `QUERY /handshake`                                         | none   | `HandshakeRequest`           | `HandshakeResponse`                             |

<!-- routes:end -->

`POST /conversations/:id/yield` has no body and returns JSON `YieldPromptResponse`:
`{ accepted: boolean }`, not SSE. An active run accepts it and ends as `completed` at its next
completion point, without waiting for background tasks or sub-agents; an idle or stopping run
returns `accepted: false`. Nothing is delivered to the run: a client sends further text as the
next prompt. Unknown conversation ids use the ordinary `not_found` error.

- A prompt is `text`, as a script types it (`/<name>` mentions in it run those skills), or
  `parts`, as a UI builds it (exactly the skills picked run). Not both. Either may carry
  `attachments` (`AttachmentInput`s, at most `MAX_ATTACHMENTS_PER_MESSAGE` and
  `MAX_MESSAGE_INLINE_ATTACHMENT_BASE64_CHARS` of inline data in all): the text may be empty, and
  `parts` empty, only when there is at least one. The host stores the files before the prompt
  starts or queues, so a prompt whose files cannot be kept is refused before it has any effect.
- `POST /conversations/:id/prompts` answers at once with `PromptSent`, never with a stream:
  `{ status: 'started' | 'queued', node, messageId, queued }`, the `node` being the agent whose
  channel carries the run and `messageId` the user message the prompt is: a started prompt has it
  now, a queued one from the moment the conversation accepts the line, and the `prompt_started`
  (or `prompt_refused`) update and the run's entries carry the same id when the line starts. A
  conversation that is busy (a prompt, or a
  run it started itself for finished work) keeps the line in its queue and starts it when that
  run ends, following the flow rules: after the model has finished when the run waits on
  `await_tasks`, otherwise once the model finishes its turn. What the prompt does arrives on the
  tree and the node's channel (`QUERY /conversations/:id/subscribe`), which a client follows. Only `text`
  can wait: a `parts` prompt to a busy conversation, a line longer than `MAX_QUEUED_LINE_CHARS`,
  or one that would take the queue past 100 lines or `MAX_QUEUED_CHARS` (100,000 characters
  together) is refused with `cannot_queue`; `PUT /queue` takes the same bounds.
- The queue's changes are entries of the tree channel, built from `QueueChanged`, `PromptStarted`
  and `PromptRefused` (`queue/`), each carrying the whole queue after the change: `queue_changed` (a line joined, or a client replaced the lines; `dropped`
  holds the message ids of the lines the edit left out, and is absent when none),
  `prompt_started` (the line about to run, with its `messageId`, before its run's entries) and
  `prompt_refused` (a line that left the queue without starting, with its `messageId`: its skill
  is gone, or the conversation can no longer be stored). The newest one says what waits. A line's
  id is the one its answer gave, so a client finds what became of it by id and never by its text.
  A line an edit keeps keeps its id, a line it adds gets one, and lines restored when a
  conversation is reopened get new ones.
- What the model sees of a file is told to a client, never blocked. `GET /conversations/:id`
  answers `model.native` (`ModelInUse`): the media types the model in use takes as they are, `[]`
  for a model that sees no file, and absent from a server that does not say (unknown, not none);
  a client reads it again after `PUT /model`. A `started` `PromptSent`, and the `prompt_started`
  entry on the tree channel, carry `attachmentNotices` (`AttachmentNotice`:
  `{ attachment, name?, reason: 'not_seen_by_model' }`, a fixed reason, at least one) for each image
  the model it starts on cannot take, which reaches it as a placeholder line. A `queued` answer has
  none: the line's `prompt_started` says it when it starts, and the tree channel's entry holds it
  with the references (left out with them under `attachmentsOmitted`). A file with a text form is
  never named.
- A queued line may carry attachments. They are stored when the line is queued, so the queue holds
  references only: `queuedAttachments` (one list of `StoredAttachment`s per line, in the order of
  `queued`, left out when no line has any) on `GET`/`PUT /queue`, on every queue entry and on
  `PromptSent`, and `attachments` on `prompt_started` and `prompt_refused` for the line itself. A
  line with no text has an empty string in `queued` and at least one attachment (the schema
  refuses an empty line otherwise); a UI shows it by the files (`describeAttachments`). At most
  `MAX_QUEUED_ATTACHMENTS` references wait in a queue. A `PUT /queue` names a line's files by their
  reference only: the host looks each one up in the conversation's store and keeps what the store
  knows, so a size, type or fact a client sends is never kept, and another conversation's
  reference is `not_found`. The tree channel's entries hold the references while they fit
  `MAX_TREE_ENTRY_CHARS` and else say `attachmentsOmitted` (the queue has them); a
  run's `run_started` entry holds the prompt's `attachments` the same way. Files a line stored
  itself are deleted when the line is removed, edited away or refused, unless another line or a
  message names them; a line that only named a stored file deletes nothing, and the lines a
  restart restores delete nothing either.
- A normal prompt's user message keeps `content`, what the model saw (with a skill's
  instructions), and may keep `parts`, what the user typed, for a UI to show the skills as chips.
  Providers send only `content`.
- `origin: 'user'` marks a prompt a person typed, set only by the host's `send`. Context a hook
  added, a sub-agent's task and a message from another agent carry none, so a hook that must act
  on what the user said (the repo's issue registration) reads `origin`, never `id`: a sub-agent's
  task has an `id` but is written by the agent that started it. The host does not check `origin`
  on history a client seeds (`StartConversationRequest.messages`) or on stored history it
  reopens: a client is the user, so what it marks `origin: 'user'` counts as the user's. A client
  must not relay an agent's text that way.
- Every failure is a `ServerError`: `{ error: { code, message } }`, where `code` is one of
  `ServerErrorCode`.
- **Files travel as bytes, not JSON.** `POST /conversations/{id}/attachments` (an `ApiRoute` with a
  `rawBody`: `maxBytes` is `MAX_ATTACHMENT_BYTES`, `query` the URL's optional `name`, held to the
  attachment-name rules) takes one file as its raw body, its media type as the `Content-Type`, and
  answers `201` with its `StoredAttachment`. `GET /conversations/{id}/attachments/{attachment}`
  answers the bytes (`response: { bytes: true }`) as a download, under the media type stored for
  the file. The server bounds an upload while it streams. The route table above says each one's
  body and answer; the API's doc (`apps/backend/docs/api.md`, "Files") has the headers.
- **A file refused has its own code.** `payload_too_large` (413: the request body is over what the
  route reads; send less, or upload the file), `unsupported_type` (415: no attachment type takes
  the media type), `invalid_attachment` (422: the bytes are not the type they declare, or the
  message holds too many files or too much data), `quota_exceeded` (507: the conversation holds as
  much as it may, which no smaller retry fixes) and, for a store that fails, the existing
  `storage_failed` (507). A reference that is not the conversation's, however it came not to be, is
  `not_found` with one message. An upload that is too slow is `request_timeout` (408: no byte for
  too long, or the whole body past its deadline; nothing was kept), and one the host cannot take
  now, for this conversation or in all, is `busy` (503: nothing was read; ask again shortly).

## Who asked

An approval names the session that asked by id only: `ApprovalRequest.sessionId` when a loop ran
the tool. A sub-agent's title, depth and parent are not repeated in the request; they are on its
node, the one place they are kept. Whether and how to show it is the UI's choice. On the tree channel an approval carries
the node that asked, and `watchTreeApprovals` from `@sheavly/client` hands that node back with each
approval, so nothing has to be looked up.

## Approval permissions

`ApprovalRequest.options` names the decisions a UI may offer. When it includes `allow_session` or `always_allow`,
the optional `keeps` array carries the exact allow-list entries the choice would save, such as
`touch *`, `git diff *`, `npm run test *` or `npx eslint *`. Each entry uses `allowEntrySchema`. A UI displays those
entries rather than guessing their scope from `command`; requests without `keeps` remain valid.
`{ decision: 'allow_session' }` grants those entries for the current conversation without persistence;
`{ decision: 'always_allow' }` saves them for the workspace. The caller owns applying the grant;
the registry refuses decisions that were not offered, and `approvalResponseOfferedBy(options)`
is the schema a client or server can validate an answer against. A grant covers every option, path and
other argument of its base command, including secret files, outside-workspace access, editing,
execution overrides and npx downloads. Built-in approvals follow the same rule. Different base
commands in a chain are checked independently. `always_ask` ignores every grant.

A grant covers its base command: `sed -n 1,200p src/a.ts` grants `sed *`. An `exact:` JSON array
names a command whose words contain spaces, such as an npm script name; it does not impose exact
argument matching.

## Run limits

`turn_end.stopReason` distinguishes `max_tokens` (output, including thinking) from
`context_window_exceeded` (the conversation no longer fits). Output recovery continues by default
and emits a `harness_notice` of kind `output-continuation` before its next call. If an explicit
continuation allowance is exhausted, the run ends with `max_tokens`; context exhaustion ends with
`context_window_exceeded`. These outcomes appear in `done`, session state and `lastOutcome`, never
`completed`.

## Models

`ModelEffort` is `low`, `medium`, `high` or `extreme`. `ModelSelection` pairs `modelId` with `effort`.
A profile keeps `lastModelSelection` and `modelEfforts`, keyed by model UUID; absent per-model
preferences start on medium. `PUT /conversations/:id/model` accepts optional `effort`: supplying it
sets and remembers effort for that model; omitting it restores that model's last-used effort.
The active model choice, the node's model on the tree channel and the stored conversation index carry the effort too.
Efforts do not change context size, tool permissions or the output-token limit.

This field was called `mode` before. The API is a clean break: a request that still sends `mode`
has it ignored, like any field the request does not define, so a client must send `effort`. Files a
store wrote with the old names are still read (see the storage design doc).

`model/` is how a model is described to a UI and stored, with no code that talks to a provider:

- A model has an **id**, a lowercase UUID that is the stem of its file (`models/<id>.json`) and
  what a request, a credential and the model switch call it by. A UUID can't name another path, so
  nothing else is accepted as a file name, and the file's own `id` must be its name: a copy or a
  rename by hand is refused, not served under another id.
- It has a **name** for people (`Astra 6`), free text, required because the file name says nothing.
  It is only a label: it is never sent to a provider and nothing is keyed by it, so two models can
  share one, and a UI shows whatever it likes. A model is picked, switched to and stored (a
  conversation's `modelId`) by its id on every route and in every file; where a person types a
  name, the client finds the model by it and sends the id, and asks which when it finds two.
- What the **provider calls the model** is a different thing, one of the adapter's own fields
  (`model` for OpenAI, `deployment` for Azure). `AdapterDescription.remoteField` says which, for an
  adapter that has one, so a UI can show both ("Astra 6", gpt-5) without knowing each adapter's
  vocabulary.
- A model's file (`ModelFile`) is `{ id, name, adapter, ...the adapter's own fields }`: flat, so it
  reads and edits by hand, and complete, so it says what it is whatever it is called. `toModel`
  reads it once into a `Model` (`id`, `name`, `adapter`, `definition`), and `toModelFile` writes
  one back. The file never holds a secret: a key lives with the profile's credentials.
- A model may also carry an optional `contextWindow`, in the envelope like `pricing`: how large a
  context the agent is told it has, so a person can choose it for cost. Every UI offers the same
  two sizes to pick from, `CONTEXT_WINDOW_CHOICES`: "300k" (300,000 tokens) and "1M" (1,000,000),
  rounded, not any provider's exact window. The backend takes any positive size up to
  `MAX_CONTEXT_WINDOW` (10,000,000, a bound against typos), so a host can give a model another
  default or round as it needs; `contextWindowLabel` names any size with `k` below a million
  and `M` from a million up (`128k`, `1.05M`), and a size that is not a whole number of
  thousands by its exact count. A model that sets none is told `DEFAULT_CONTEXT_WINDOW`
  (300k). The setting only says what the agent is told: it doesn't limit what the provider
  accepts. A `usage` event repeats the window its call ran against (`ModelUsage.contextWindow`),
  so a UI can show usage against it without looking the model up.
- A model may also carry an optional `native`, in the envelope too: the media types it takes as
  they are (`image/png`), to narrow what its adapter sends. Left out, the adapter's own list
  applies; `[]` is a model that cannot see images, which is then given text and placeholders. It
  never adds a type its adapter cannot send. The backend applies it when it builds the provider.
  **A text-only model must set `native: []` in its model file:** left out means the adapter's
  full image list, since the harness cannot know which models see images. A media type listed
  twice is refused.
- `AdapterDescription` is what `GET /adapters` says about an adapter: its kind, a description,
  the fields a model of it takes as JSON Schema (a field a person must keep secret carries
  `secret: true`), and the names of the secret fields. A UI builds its form from it, and needs no
  provider code to do so.
- `KeyCheck` is how a check of a model's key ended: `valid`, or `invalid` (the key was refused),
  `not_found` (the endpoint or deployment doesn't exist), `rejected` (the provider answered but
  refused the request) or `unreachable`, with a fixed message, never the provider's own text, so a
  key can't come back in it.
