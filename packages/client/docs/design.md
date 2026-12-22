# Design

How a UI calls the backend: one client built from the API's routes (`API_ROUTES`,
`@sheavly/protocol/api/`), the same table the backend's routes follow, so the two can't drift
apart without a type error. What each route does is [the backend's API](../../../apps/backend/docs/api.md).

## Calls

Each route is one call by name, its path params and body typed from the contract's schemas,
`QUERY` included:

```ts
const client = createClient({ url, token });
const { id } = await client.call('startConversation', { body: {} });
const { skills } = await client.call('querySkills', { id, body: { search: 'review' } });

const { messageId } = await client.call('sendPrompt', { id, body: { text: 'hi' } });
```

- `sendPrompt` (`POST /conversations/:id/prompts`) is answered at once, the prompt started or
  queued, with the `messageId` it was accepted with. What the prompt does is read from the
  conversation's channels, which a UI follows from before it sends (see
  [Subscriptions](#subscriptions)): the tree channel's `prompt_started` (or `prompt_refused`, or the
  `dropped` of a `queue_changed` for a line an edit of the queue removed) and the main agent's
  `run_started` name that `messageId`, and the agent's `done` ends the run. The prompt is known by
  that id, never by its text, so two identical lines are told apart.
- `call`: a route that answers JSON. The answer is parsed with the route's schema, so ids keep
  their brands, and one off the contract throws `AnswerError`.
- `send`: a route that answers nothing (`204`).
- `upload`: a route that takes a file as its raw body (`{ file: { bytes, mediaType, name? } }`:
  the media type is the request's `Content-Type`, the name goes in the query) and answers JSON,
  parsed as `call` does. `download`: a route that answers a file: its bytes (read to at most
  `MAX_ATTACHMENT_BYTES`: a longer one throws `AnswerTooLargeError`), the media type the backend
  stored, and the name from its `Content-Disposition` (`filename*`, UTF-8 only, decoded from
  percent-encoded bytes, else the plain `filename`), for showing and never a path to write to:
  it is cut to its last path component, stripped of control and bidirectional characters, capped
  at 255 characters and `undefined` when empty, `.` or `..`. A caller that writes it to disk must
  still choose its own path. The conversation id and reference are validated as UUIDs before the
  URL is built (`InvalidParamError`), so `.` or `..` cannot normalise into another route. An
  upload has a deadline and minimum rate (see `apps/backend` `docs/api.md`) and may be refused
  with `request_timeout` (408) or `busy` (503): a plain `RefusedError` with that code.
  A file the backend refuses on these two routes throws `AttachmentRefusedError` (a
  `RefusedError`; the same codes on another route stay a `RefusedError`), whose `reason`
  is `payload_too_large`, `unsupported_type`, `invalid_attachment` or `quota_exceeded`; a failing
  disk is a plain `RefusedError` with `storage_failed`, so a UI tells a full conversation, a bad
  file and a fault apart. `inlineAttachment` and `attachmentReference` (`attachment/`) build the
  `attachments` of a prompt or of a queued line.
- `open`: a route's server-sent event stream, raw: the subscriptions read it (`readSseFrames`
  gives its frames).
- A refused request throws `RefusedError`, with the backend's `code` (`not_found`,
  `unknown_model`, …) to branch on. The client reads at most 4 KB of a private route's refusal
  too: a longer one is cancelled at the bound and the error keeps its status with a fixed message and
  no `code`.
- A public route's answer over 4 KB throws `AnswerTooLargeError`, and its redirect
  `RedirectedError`.

The token goes in a header on every request to a private route, never in a URL, and never on a
public route (`getHealth`, `queryHandshake`: the contract's `public: true`, read from
`API_ROUTES`). `fetch` can be passed in: a proxy, or a test's fake.

### Through a gateway

`ClientOptions` is one of two ways to reach a backend: `{ url, token }`, or `{ url, gateway: true }`.
The second is for a page whose own origin serves a gateway that holds the token: the client has none
to send, so it never builds an `Authorization` header, on a private route or a public one, and a
`token` beside `gateway: true` is a type error (`token?: never`). `createClient` also throws
`TypeError('A gateway client takes no token')` for plain JavaScript that passes one, whatever the
value of `gateway` (`1` and `'yes'` count), a message that names no value. A gateway client adds `GATEWAY_REQUEST_INIT` to every request:
`credentials: 'same-origin'`, so the browser's cookie goes to the page's origin and no other, and
`redirect: 'error'`, since a gateway never redirects and following one would carry the request
elsewhere. A public route keeps its own `redirect: 'manual'` policy (`RedirectedError`).

`url` is absolute, and the client does not read `location`, so it stays free of the DOM: the page
passes `new URL('/api', location.origin).href`. Every route's path follows the path of `url`
(`joinUrl`, `client/`): `new URL(path, url)` would drop a prefix such as `/api`, because a path that
starts with `/` replaces the base's path. A trailing slash on `url` is not doubled, and a query or
fragment on it is dropped. This holds for a client with a token, and for `createPublicClient` and
`verifyServer`, which ask their public routes through the same join; for a `url` that is just an
origin nothing changes.

A gateway client is stricter about its `url`, because it is the one place a page's own origin is
trusted with a cookie: `createClient` throws `TypeError('A gateway URL must be an absolute http(s)
URL with no credentials, query or fragment')` for a relative URL, a scheme other than `http` or
`https` (`ftp://…`), a user or password (`http://u:p@host/api`), or a query or fragment. The
message is fixed and never echoes the URL, so a credential written in one is in no error or log.
A client with a token keeps the behaviour it had: `joinUrl` drops a query or fragment there.

## Verifying a server

A token must not be sent to a server before it has shown it is the right one. `createPublicClient({ url, fetch? })`
(`client/`) is a client with no token: it takes only the public routes (a private route name is a
type error, and throws at run time), so it can never send one. `verifyServer({ url, token,
instanceId, fetch?, signal?, timeoutMs? })` uses it to ask `QUERY /handshake` with a fresh nonce
for every call, and checks the proof the server answers with, a HMAC only a holder of the token
and the instance id can make. The token is used to check the proof, and is in no request, result
or error. A client never sends the token to whatever answers at the URL, except to a process that
relays the handshake to the real server (see "The boundary" in `docs/shipping.md`): the proof
shows that the real server answered, not that nothing stands in between.

It answers one of:

- `{ status: 'verified', protocolVersion }`: the server proved it, on a compatible protocol.
- `{ status: 'version_mismatch', older, client, server, message }`: the server proved it, but
  speaks a protocol this client can't. `older` says which side to update; `message` says what to do.
- `{ status: 'wrong_server' }`: another token or instance, a replayed or made-up proof, an
  answer that is not the contract's, an answer over 4 KB (the client stops reading, cancels the
  body and goes no further) or a redirect (a public route is never redirected, so the verdict is
  about the address it was given). A server that does not prove it is told nothing about
  versions: the versions are compared only after the proof verifies.
- `{ status: 'no_handshake' }`: the route answered `404` or `401`: a server without the route, or
  something that is not Sheavly. It is not a verdict that the server is Sheavly: nginx, another
  app or an impostor answers `404` too, and an impostor chooses to.

Only `verified` and `version_mismatch` come from a server that proved it holds the token, so only
they may lead to sending the token. `no_handshake` and `wrong_server` never do.

A server that is not there (connection refused, an abort through `signal`) or that does not
answer within `timeoutMs` (5 s unless set) is not a verdict: `verifyServer` throws, as every call
of this package does, so the caller decides what that means (start a server, say). A refused
connection throws the transport's own error and a silent server throws `VerifyTimeoutError`: both
are a failure to reach a server, not an answer from one, so neither is `wrong_server`. The
caller's own abort is thrown as the transport threw it, not as a timeout. An empty `token` throws
`EmptyTokenError` before any request is made. The terminal will use the check before it sends the
token anywhere.

The routes the contract marks `public` read their answer through a bound (4096 bytes,
`PUBLIC_ANSWER_MAX_BYTES`) and never follow a redirect, whoever calls them: what listens on the address may be anything.
They ask with `redirect: 'manual'` and treat any redirect answer (a 3xx status or a browser's
`opaqueredirect`) as `RedirectedError`, so a redirect is `wrong_server` however the platform's
`fetch` words it; the answer's body is cancelled unread. A private route keeps `fetch`'s redirect default;
undici drops `Authorization` when a redirect leaves the origin.

## Approvals

An approval is a request on the tree channel, with the node that asked (an agent's title and
parent are on that node). `watchTreeApprovals` (`approvals/`) follows the tree as one that answers
approvals and calls `onApproval` with a `TreeApproval` (the request, its `node` and the `asker`,
the node as the tree has it), once for each approval, and `onGone` when it no longer waits: see
[Subscriptions](#subscriptions). Whether and how to show the asker is the UI's choice. Key a UI by
the approval's id.

## Reconnecting

A subscription resumes after a drop from the cursor of the last frame of each channel, so a
dropped connection loses nothing (see [Subscriptions](#subscriptions)). On a drop the client waits
(250 ms, doubling to 5 s, `backoffAfter`) and opens again. A stream that stayed up 30 s was
healthy, so it starts the count again. When the attempts in a row, with no frame arriving, have
failed for an hour (`RECONNECT_BUDGET_MS`, or `ReconnectPolicy.budgetMs`; the count of `attempts`
is the other way to bound it), it throws `StreamLostError`, with the `cause`, so a UI can show that
it lost the stream instead of guessing. The hour is read from `performance.now()`, which on Linux
and macOS stops while the machine sleeps: a stream followed across a sleep, however long, is
opened again on waking, and the time asleep is not spent. A refusal (4xx) or an entry off the
contract is not retried. While the tree is down nobody listens for approvals, so a request made
then is refused, not held.

A line a client takes out of the queue (`PUT /queue`) gets no `prompt_refused`; its id is in the
`dropped` of the `queue_changed` that follows. A line the edit leaves out in the moment it is
already starting is not in that `dropped`: it still starts, unless a stop reaches it first (then a
later `queue_changed` drops it) or it cannot start (then `prompt_refused`).

`answerWhileWaiting` (`approvals/`) wraps a call to `answerApproval` and treats `unknown_approval`
(answered elsewhere, or its call was interrupted) as done: the one place that rule lives.

## Subscriptions

A conversation's channels are read through `QUERY /subscribe`: the tree channel (what exists and what
waits for the user) and one channel for each node a UI shows. The server keeps no state for a
connection, so the client keeps each channel's cursor and sends them again when it opens again.

```ts
const stop = new AbortController();
const watch = await watchTree({ client, id, onChange: render, signal: stop.signal });
const entries = await followNode({ client, id, node, from: 'tail:200', signal: stop.signal });

for await (const entry of entries) show(entry);

// Commands are typed calls of the contract's routes, no wrapper:
// `ended` is whether the process had exited within the server's wait; false means the kill was sent and it may still run:
const { ended } = await client.call('cancelNode', { id, node });
await client.send('messageNode', { id, node, body: { text: 'look at the tests first' } });
const sent = await client.call('sendPrompt', { id, body: { text: 'hi' } }); // PromptSent
// A kept conversation is deleted for good; a live one is refused (`conversation_live`), an unknown one is `not_found`:
await client.send('deleteStoredConversation', { id });
// A kept conversation is named without reopening it, and keeps its last activity; a live one is refused
// (`conversation_live`: `renameConversation` names it), an unknown one is `not_found`, a bad title `bad_request`:
await client.send('renameStoredConversation', { id, body: { title: 'Release notes' } });
// A kept conversation stored before the channel layout is migrated (a live one is refused, `conversation_live`):
const { outcome } = await migrateStored({ client, id, onProgress: showStatus });
```

- `migrateStored({ client, id, deadlineMs?, onProgress?, pollMs?, now?, wait? })` (`client/`) calls
  `migrateStoredConversation` and returns its `{ outcome, reason? }`. The first migration of a huge
  conversation can outlast the five minutes Node's fetch waits for response headers (the global
  `fetch` throws `TypeError: fetch failed` whose `cause` is undici's error with the code
  `UND_ERR_HEADERS_TIMEOUT`, found by walking the `cause` chain). The server keeps migrating and a
  repeated call joins it, so that failure is never reported: the call is sent again, after a 1 s
  pause (`MIGRATE_RESEND_PAUSE_MS`, so a proxy that fails at once is not spun on), until
  `deadlineMs` (30 minutes, from the first send) has passed, then `MigrationTimeoutError`. Any other
  failure is the client's own typed error (`not_found`, `conversation_live` as a `RefusedError`).
  A re-send is not equivalent to a first call: a call that outlasted five minutes can only have been
  a running migration, so when a re-send after a timeout answers `has_channels` the earlier call
  made them, and the result is `{ outcome: 'migrated', afterTimeout: true }` (finished while
  waiting). `nothing_to_migrate`, `failed` and a `migrated` answer pass through unchanged, and a
  `has_channels` of a first call stays `has_channels`.
  With `onProgress`, `getStoredConversationMigration` is polled every `pollMs` (1 s) while the call
  is outstanding and each `MigrationStatus` is passed on; a failed poll is skipped, a callback that
  throws ends the polling (its result and the call's are untouched), and polling ends when the call
  settles, either way. Time is `performance.now()` and the waits (between polls and before a
  re-send) are injected (`now`, `wait`), so a test needs no real time.

- `subscribeChannels({ client, id, subscriptions, approvals?, signal })` (`client/`) is the base:
  the frames of the channels, each once. Entries and `head` and `snapshot` frames are given as they
  came, and so is the first `replayed` frame of a channel, which says its replay ended and moves no
  cursor (a resumed connection replays again and sends another, which is not given again); a channel that ended `completed` or `failed` ends with an `end` frame, and the generator
  ends when every channel has. It resolves once the server accepted the first connection.
- **Resuming.** A dropped connection is opened again with each channel that has not ended asked
  from the cursor of its last frame (a channel with no frame yet is asked as it was first asked, so a
  drop before the `head` of a `now` subscription reopens at `now`), so nothing is missed and
  nothing comes twice: a frame at or before a channel's last cursor is dropped, except a command's
  `closed` entry, whose cursor is that of the output before it. The wait, the budget and the
  `StreamLostError` are those of `ClientOptions.reconnect` (see Reconnecting). A channel the
  server cut off because the reader did not keep up (`end` with `cut_off`) is left and asked for
  again from its cursor, and counts as a failed attempt when nothing came of it, so it cannot loop for ever.
  A refusal (a 4xx, `cursor_out_of_range` included) and an entry off the contract are thrown, since
  asking again gets the same answer: the caller asks from somewhere else. The one refusal that is
  asked again is `429` (`too_many_subscriptions`: the server serves as many as it may and says to
  ask again when one has ended, which a client that leaves one connection and opens another meets
  for a moment), once the first connection is open; the first connection's refusal is thrown at once.
  A server that cuts a channel off after every frame it sends is reconnected to with a wait each time
  and never reaches the budget, since a frame that arrives starts the count again.
- **Bounded.** The reader is pulled, and holds the frame being read (and the frames one chunk of the
  transport completes), in pieces joined a thousand at a time so that its size is about its
  characters however the server cuts it into chunks (3,000,000 one-character chunks of a frame held
  about 3 MiB). A frame past `MAX_SUBSCRIBE_FRAME_CHARS` (64 MiB; the tree's snapshot at its bounds
  is about 32 MiB) throws `AnswerTooLargeError` and is not retried; the bound is checked after each
  chunk, so a frame may pass it by one. A slow reader is cut off by the server and resumed, never
  buffered for. A tree that grows past what a snapshot may hold (more than 1,000 nodes, or
  more than 1,000 waiting approvals) is off the contract and is refused (`AnswerError`), not kept:
  the protocol's rule drops only an ended node nothing hangs from, so open nodes and the parents of
  kept ones would pile up without end, and each entry costs a pass over them all.
- `watchTree({ client, id, approvals?, onChange, onEntry?, signal })` (`tree/`) keeps the tree: the
  snapshot, then each entry folded in with the protocol's one rule (`applyTreeEntry`). `tree()` is
  what it is now and `onChange` is told of each change, not of an entry that changes nothing in it.
  `onEntry` is told of every entry of the tree channel once, in channel order and before `onChange`
  for it, with the tree before and after (the same object for an entry that changes nothing: the
  queue, a prompt started or refused, a storage failure, an extension's event), so a reader of the
  conversation's notices needs no second connection. It is not told of the snapshot, of another
  channel's frame or of an entry off the contract; a resume tells no entry twice, and after
  `cursor_out_of_range` the snapshot replaces the tree and the entries in the gap are not told. A
  hook that throws ends `ended` as `onChange` does. After a
  reconnect the tree equals the snapshot of that moment; when the server no longer holds the position
  (`cursor_out_of_range`) it asks again from `snapshot`, which replaces the tree. `ended` resolves
  when the tree channel ends `completed` and when the signal aborts, and rejects with
  `ChannelFailedError` when the channel ends `failed` (storing it failed, or its conversation closed:
  nothing more will come and the claim to answer approvals is gone), with a refusal, with
  `AnswerError` for a tree off the contract, and with whatever `onChange` throws. It starts at once,
  so attach a handler to `ended` (a rejection nobody handles is an unhandled rejection).
- `watchUsage({ client, id, onChange, signal })` (`usage/`) keeps what the conversation has used: the
  snapshot, then each entry folded in with the protocol's one rule (`applyUsageEntry`). `usage()` is
  the total and each node's figures (calls, tokens, the cache tokens among them, the estimated cost,
  an agent's context), and `onChange` is told of each change. The backend counts it once, and an
  entry says what a node and the total now are, not what was added, so the client adds nothing up
  and has nothing to dedupe: an entry told twice gives the same usage. It follows as `watchTree`
  does (both are `followChannelView`, in `client/`: the same reconnect, the same asking again from
  `snapshot`, the same `ended`), and refuses usage off the contract (more than 1,000 nodes,
  `AnswerError`). A one-off look is the typed call `client.call('getUsage', { id })`. The
  conversation's details carry no usage: this and that call are where a UI reads it, as the
  terminal's status line does.
- `watchViews({ client, id, onChange, onFrame?, capabilities?, signal })` (`views/`) keeps the conversation's views:
  the snapshot, then each entry of the views channel folded in with the protocol's one rule
  (`applyViewEntry`). It returns `{ views(), ended, resync() }`: `views()` is the registry as it
  stands (`ViewsState`), and `onChange` is told each time it changes, not for the channel's opening
  on no views nor for an entry told again. It follows as `watchUsage` does (`followChannelView`: a
  drop resumes from the cursor of the last entry, nothing missed or told twice, and a position the
  server no longer holds, `cursor_out_of_range`, is asked for again from `snapshot`, which replaces
  the views). Unlike usage an entry has to fit what is held, so the fold's refusals are handled by
  what they say: `stale` (an entry no newer than the view held) is ignored, `out_of_order` and
  `unknown_view` mean the views and the channel have parted and the views are asked for afresh from
  `snapshot`, and any other refusal is an entry no writer would have written: `AnswerError`, with
  the views as they were (a refused entry never changes them). `resync()` asks for the snapshot
  on demand and does nothing once `ended` has settled. A snapshot always makes a new views object,
  so `onChange` is told of one even when it equals the views held (after `resync()` on unchanged
  views): that is unlike `followChannelView`'s own rule, which skips a frame that changes nothing,
  and it is the one `watchViews` keeps. A server that has no views channel refuses the first
  connection (`RefusedError`, `not_found`), thrown by `watchViews` itself: a UI reads that as no
  views.

  `capabilities` (`AttachedUiCapabilities`: the catalogue version, the extended components and
  optional surfaces it draws, the live sources it follows and the input it takes) is what this UI
  tells the conversation, so an extension can tell which UIs are attached. It is sent as `ui` on
  every connection the watch opens (the server keeps nothing between connections, so a resume
  counts the UI again), and nothing is sent without it: the watch is then a UI that draws the
  transcript only. The client does not check it (its type is the contract's, and the server's schema
  refuses a value off it, as it refuses any other body), and `subscribeChannels` takes it too. The
  terminal and the web UI do not send it yet.

  **What is bounded, and what is not.** Bounded: the fold's refusals that ask for the snapshot
  (`out_of_order`, `unknown_view`) are counted in a sliding window, and more than
  `MAX_VIEWS_RESYNCS` (5) of them within `VIEWS_RESYNC_WINDOW_MS` (60 s) fail `ended` with
  `AnswerError`, however the views change in between. A legitimate server refuses only on a real
  gap, never in a steady stream. The count is per watch, and the clock is `performance.now()`
  unless a test passes `now`. Not bounded: a server that answers `cursor_out_of_range` to every
  resume (the shared follower asks again from the snapshot at once, with no backoff, as
  `followChannelView` does for every channel); a caller that calls `resync()` in a loop (it is
  outside the budget); and the length of a stream of entries. Each re-ask puts a full snapshot on
  the wire and parses it, up to the protocol's bounds. Measured over real HTTP on a loaded
  machine, so read the figures as orders of magnitude: about 11 to 12.6 MB for 255 to 256 views,
  roughly 200 ms of client CPU plus 100 to 150 ms of server CPU, 200 to 300 ms of wall time, and
  a transient client heap rise of 100 MB or more (it falls back after a collection, no leak).
  Ten in a row took about 3 s and moved about 110 MB. The budget (5 fold-refusal re-asks per
  60 s) therefore caps what a hostile server can cost the client at about five snapshots (about
  56 MB) per window, an estimate extrapolated from these figures and not measured at full size.
  A UI that must not be driven that way limits it itself.

  `onFrame` is told, in order and once, of each snapshot and entry the client took
  (`{ type: 'snapshot', snapshot }` and `{ type: 'entry', entry }`, schema-parsed: the protocol's
  schemas accepted them, which does not make their strings safe to draw), before the new views
  are assigned and before `onChange` is told of what it changed. An entry the fold throws on
  (`out_of_order`, `unknown_view`, the `invalid_` ones) is not told; a stale one is, since it is
  folded without a change. So `views()` called inside `onFrame` is still the previous state, and
  if `onFrame` throws the views are not advanced and `ended` rejects with the caller's error. The
  payload is read-only: the event, the snapshot and its `views` array (the watch's own state) and
  the entry are frozen one level deep, which costs one pass over the array and no copy, and what
  lies below is not frozen, so do not mutate it. It is for a UI runtime
  that folds the views itself (the `ViewFeed` port of `@sheavly/ui-runtime`, which the client does
  not import): the app that holds both adapts it, asking for a snapshot when the runtime's own
  fold refuses an entry.

  > **Views are untrusted.** A view's strings (alt text, text runs) come from extensions and reach
  > a renderer raw: the UI runtime resolves them, and a renderer must draw them as text. A UI draws
  > `runtime.views()` and never the `onFrame` payload. See
  > [`packages/ui-runtime/README.md`](../../ui-runtime/README.md).

  ```ts
  import type { createClient } from '@sheavly/client/client/client.helper';
  import { watchViews } from '@sheavly/client/views/watch-views.helper';
  import type { WatchedViews } from '@sheavly/client/views/views.types';
  import type { ConversationId } from '@sheavly/protocol/server/server.types';
  import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';

  type Client = ReturnType<typeof createClient>;

  function viewFeedOf(params: {
    client: Client;
    id: ConversationId;
    onFailure: (error: unknown) => void;
  }): ViewFeed {
    let current: WatchedViews | undefined;
    let subscribed = false;
    // A request made before the watch has resolved is kept and replayed then, not dropped.
    let requested = false;

    return {
      subscribe(listener) {
        if (subscribed) throw new Error('this feed has one subscriber');

        subscribed = true;

        const stop = new AbortController();
        const tellFailure = (error: unknown) => {
          if (!stop.signal.aborted) params.onFailure(error);
        };

        watchViews({
          client: params.client,
          id: params.id,
          onChange: () => undefined,
          onFrame: listener,
          signal: stop.signal,
        }).then((watch) => {
          current = watch;
          // A failure of `ended` is the end of the views: tell the UI, it is not retried here.
          // Leaving (the unsubscribe aborts) is not a failure.
          watch.ended.catch(tellFailure);

          if (requested) watch.resync();
        }, tellFailure);

        return () => stop.abort();
      },
      requestSnapshot() {
        if (current) current.resync();
        else requested = true;
      },
    };
  }
  ```

- `watchNodeUsage({ client, id, node, onChange, signal })` (`usage/`) is `watchUsage` for one node:
  `onChange` is told that node's record (`undefined` while it has none, and again when the backend
  stops keeping it) each time it changes, and nothing for another node's change. A record with no
  calls is told as it is: a main agent holds the window its first call will run against.
- `followNode({ client, id, node, from?, onLive?, signal })` (`nodes/`) reads one node's channel to its
  `closed` entry: an agent's `updated` entries, a command's or a service's output in pieces at byte
  offsets. It throws `ChannelFailedError` when the channel ended `failed`, since what was read is not
  all of it. A `live` frame (what an item says as it happens: an item started, a message's text
  grown) is not an entry and is never yielded: `onLive`, when given, is told of each one of the
  node's channel, in order with the entries, as the generator is read; without it they are skipped.
  A live frame has no cursor, so a reconnect can tell one again, and the reader settles it by the
  offsets the frame carries. The backend sends them for an agent's channel.
- `attachChannels({ client, id, signal })` (`attach/`) reads a running conversation from its start and
  carries on live over the same subscription. It makes at most three requests: the tree's snapshot
  (`from: snapshot`), left as soon as it is read, to learn the main agents' lineage (every agent
  with no parent: a reopen makes a new node and closes the old one `lost`; the snapshot keeps the
  `lost` ones, but a main agent the registry has dropped from the tree is not replayed); then one
  request for the tree and each of those agents' channels `from: start` or, when the server refuses
  that as over what a request reads (`bad_request`), `tail:1000` (`MAX_TAIL`) of each, with the tree
  folded from the snapshot already read. A tail that is refused the same way (a conversation of
  large entries) is asked again with a quarter as many entries (1000, 250, 62, 15, 3, 1). The host
  uses `bad_request` for other refusals too, but the client builds a well-formed request itself, so
  another `bad_request` fails every tail and the last refusal is thrown: nothing is hidden. A tail may reach tree entries at or before the
  snapshot's cursor: they are replayed but not folded over the snapshot, so no intermediate tree
  shows a node the snapshot has closed as open. It resolves once every channel's `replayed` marker has arrived, with
  `{ replay, tree, truncated, notShown?, earlierMainAgents, earlier, live }`.
  - **`earlier`** is where to read on from for what a tail left out: for each channel that has
    entries before the first the replay holds, the cursor of that first entry (empty for a whole
    history). `loadEarlier({ client, id, earlier, tree, limit?, signal })` (`attach/`) reads the
    page before each of them with `QUERY /conversations/{id}/history` (`queryHistoryPage`,
    `EARLIER_PAGE_ENTRIES` = 200 entries a channel unless given), and answers
    `{ entries, earlier }`: the entries in the order they happened, each with `tree` (the tree the
    reader holds) around it, and the cursors for the next call, empty once all is loaded. Channels
    go at different paces (a busy one's page reaches back a short while, a quiet one's a long one),
    so a call keeps only what no later call can undercut: nothing older than the newest first entry
    of a channel that still has earlier ones. A channel's cursor goes back only by what was kept, and
    an entry left out is read again next time, so what a call brings is all older than the call
    before it, and every entry comes once. A page
    the server refuses as over what a request reads (`bad_request`) is asked again with a quarter
    as many entries, down to one, whose refusal is thrown with any other; nothing is changed on
    the server, so a call that failed is made again with the same `earlier`.
  - **The replay** is every entry of all those channels that arrives before the LAST channel's
    marker, whichever channel it is of (the channels' histories are read at different moments, so an
    entry told after its own channel's marker can be older than one replayed from another), then
    sorted with `compareEntryOrder` (no stamp first, then `order`, `at`, channel, cursor; the sort
    is stable) and folded through the tree. Each is `{ entry, before, after }`: the entry as it came
    (`channel`, `cursor`, `at`, `order`) and the tree before and after it (the same object for
    anything but a tree entry that changes the tree), which is what a feed hands the code that places
    a sub-agent's card where its parent called the tool.
  - **`live`** is what follows, in the order it arrives: an entry (`kind: 'entry'`, with `before` and
    `after`, the fold going on), a `live` frame (an item as it happens) and the `end` of a channel,
    which is passed on whatever its reason. The live frames and ends that arrived before the last
    marker are released first, in arrival order, except the live frames of an item that a completed
    `item` entry of the replay already says (a live frame carries its `itemId`, the entry its
    `item.id`): a delta after its item is complete would be stale. Frames of an item still open stay.
    Only frames after the last marker go straight through. Within a channel, arrival order is the
    order written; across channels the replay's sort decides, so near the seam entries are drawn in
    `order`. Nothing is repeated or missing at the boundary, since the server sends each marker after
    its channel's history and before anything later. `live` holds the connection: read it to its end or abort `signal`.
  - **Resuming** is `subscribeChannels`': a drop in the replay or in `live` resumes from each
    channel's cursor, and the marker of a channel the first connection never reached is the resumed
    connection's.
  - **Truncation.** A tail result has `truncated: true` and `notShown`, the entries before the tails
    (each channel's entries are numbered, so it is known), when some are not shown. A conversation of
    more main agents than a request may name (31, the tree takes the 32nd channel) is read for the
    newest 31, and `earlierMainAgents` is how many are left out.
  - **Failures.** A refusal is thrown as it is: `not_found` for a conversation that is not running
    (reopening is the caller's), `cursor_out_of_range`. A channel that ends `failed` while any
    channel's replay is incomplete, before or after its own marker, throws `ChannelFailedError`; an abort in the replay throws the signal's reason, and in `live`
    ends it quietly. It never sets `approvals`, reopens or closes anything.
- `watchTreeApprovals({ client, id, onApproval, onGone?, signal })` (`approvals/`) follows the tree
  as one that answers approvals, so a tool that asks waits for the user instead of being refused, and
  tells of each approval once with the node that asked (`TreeApproval`), and when it no longer waits.
  It resolves once the server accepted the connection, which is when the claim counts: send the
  first prompt after it. While the connection is down nobody listens, and a request made then is
  refused.
- There is no route that follows the whole conversation: the
  terminal reads its approvals and its background counts from the tree (`watchTreeApprovals`,
  `watchTree`), its chat's transcript from a feed on the tree channel and the main agent's channel,
  and its demo and workbook from the channels of every node (`followNode` and the tree). A prompt
  is sent with `call('sendPrompt')` and its run read from those channels.

## Testing a UI

`fakeServer(handlers)` (`testing/`) is a `fetch` that answers the API's routes as a test says:
each request is matched to its route in `API_ROUTES`, a JSON answer is checked against the route's
schema (so a fake can't answer what the real backend couldn't), and `calls` records what was sent.
A UI tests its own logic on it; the real routes are tested end to end in the backend. A stream
route's handler yields that route's own frames (a subscribe stream's, sent as the backend sends
them, with their event names and no id) or a refusal.
Its streams are taken as they are read, so a handler that throws drops the connection after the
frames before it, as a network does.

## Running in a browser

The client's source uses only what a browser has (`fetch`, streams, `TextDecoder`, `AbortSignal`,
`URL`) and imports no module of Node: not `node:`-prefixed, not a bare built-in such as `fs`, and
not by a static, dynamic (any quote, a template too) or `require` import. The same holds for
`@sheavly/protocol`, which it parses with. `src/__tests__/browser-safe.test.ts` scans the
production source of both and fails on one; the `testing/` folders, fakes and tests are Node's and
are left out.

The scan is a text scan, not a proof. It reads each file as text, so a comment that spells an
import out is reported too (reword it), and what it cannot read it reports rather than passes: a
module name that is computed (`import(name)`, a template with `${}`) cannot be shown safe. It also
reports `createRequire`, `process.binding`, `process.versions` and `globalThis.process`, and a
production file that imports a `testing/` folder or a `.fake` file, which could hide a Node import
from the scan. It cannot see a Node API reached some other way. What a Node module used to give is
a small local helper (`isEqualJson`, in `usage/`).

## Other languages

A client in another language reads `openapi.json` (`@sheavly/protocol`), written from the same
table. It isn't generated into this package: the generators don't yet read OpenAPI 3.2's `QUERY`
or its stream `itemSchema`, which the subscribe route uses.
