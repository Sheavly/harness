# @sheavly/client

The harness's HTTP client for UIs: every route of the API (`API_ROUTES`, in `@sheavly/protocol`),
its params and body typed and its answer parsed with the contract's schemas, and its server-sent
event streams. A transport (`sheavly.transport`): only apps depend on it, so the library always
runs in-process without it. The routes themselves are the backend's (`apps/backend`).

```ts
import { createClient } from '@sheavly/client/client/client.helper';

const client = createClient({ url, token });
const { id } = await client.call('startConversation', { body: {} });

// The send is answered at once; the run is read from the conversation's channels (below).
const { messageId } = await client.call('sendPrompt', { id, body: { text: 'hi' } });
```

A file is uploaded as the raw bytes (up to 32 MiB; the media type is the file's own and the backend
checks the bytes are that type), named in a prompt by its reference, and downloaded again with the
type and name the backend stored. A small file can go inside the prompt instead.

```ts
import {
  attachmentReference,
  inlineAttachment,
} from '@sheavly/client/attachment/attachment-input.helper';

const stored = await client.upload('uploadAttachment', {
  id,
  file: { bytes, mediaType: 'image/png', name: 'screenshot.png' },
}); // AttachmentRefusedError: payload_too_large, unsupported_type, invalid_attachment, quota_exceeded
const prompt = { text: 'what is this?', attachments: [attachmentReference(stored)] };
// or: attachments: [inlineAttachment({ bytes, mediaType: 'image/png' })]  (a prompt's body is at most 5 MB)
await client.call('sendPrompt', { id, body: prompt });

const file = await client.download('getAttachment', { id, attachment: stored.attachment });
// file.bytes, file.mediaType (the stored one), file.name (for showing, never a path to write to)
```

What the model sees of a file: `getConversation` answers `model.native`, the media types the model
in use takes as they are (`[]` for a model that sees no file; absent from a server that does not
report it, which is unknown, not none; read it again after `switchModel`). A started prompt's
answer (`sendPrompt`) and the `prompt_started` update of the tree channel carry
`attachmentNotices` (`{ attachment, name?, reason: 'not_seen_by_model' }`) for an image sent to a
model that cannot see one: it reaches that model as a placeholder line. A queued line's answer has
none, since its `prompt_started` says it when the line starts.

The download's `name` is a server's choice, cleaned for showing: only its last path component,
without control or bidirectional characters, at most 255 characters, never `.`, `..` or empty (then
it is `undefined`). It is read from `filename*` (UTF-8 only), else a plain `filename`. A caller
that saves the file must still choose its own path. The conversation id and the attachment
reference are checked as lowercase UUIDs before the request (`InvalidParamError`, nothing is
sent), so `..` never reaches another route. Only the upload and download routes map `payload_too_large`,
`unsupported_type`, `invalid_attachment` and `quota_exceeded` to `AttachmentRefusedError`; the
same codes on another route stay a `RefusedError`. An upload must make progress: the backend
refuses a body that sends no byte for 10 s, or that is not whole within 120 s, with
`request_timeout` (408), so 32 MiB needs about 2.2 Mbit/s (280 KB/s) or better. It refuses an upload
with `busy` (503) when its conversation already holds 8 uploads or the host 64; ask again shortly.
Both are a plain `RefusedError` with that `code`; see `apps/backend` `docs/api.md` ("Files").
The backend sets no CORS headers: a browser on another origin cannot use this client against it.

A page reaches the backend through a gateway on its own origin, which holds the token and adds it on
its side. For that, the client has a mode with no token: `gateway: true`. It sends no
`Authorization` header at all, on any route, sends the browser's cookie to the page's own origin
only (`credentials: 'same-origin'`), follows no redirect, and takes a `url` that may carry a path
prefix, which every route's path follows. A token with `gateway: true` is a type error, and
`createClient` throws `TypeError` for one that gets past the types. So does a `url` that is not an
absolute http(s) URL, or that holds a user, a password, a query or a fragment; the message is fixed
and names no part of the URL, so a credential put there is in no error.

```ts
// In a page served by the gateway: `/api` is where the gateway forwards to the backend.
const client = createClient({ url: new URL('/api', location.origin).href, gateway: true });
const { serverVersion } = await client.call('getHealth', {});
```

The prefix applies to every client, token or not: `https://host/api` and `/conversations` are
`https://host/api/conversations`.

A conversation's channels are read through subscriptions: the tree kept live, and one node followed,
each resumed after a drop from the cursor of its last entry, with nothing missed and nothing repeated.

```ts
import { watchTree } from '@sheavly/client/tree/watch-tree.helper';
import { followNode } from '@sheavly/client/nodes/follow-node.helper';
import { watchViews } from '@sheavly/client/views/watch-views.helper';

const watch = await watchTree({ client, id, onChange: render, signal });
watch.ended.catch(showThatTheTreeIsNoLongerLive); // it rejects when the channel fails or is refused
for await (const entry of await followNode({ client, id, node, signal })) show(entry);

// The conversation's views: the registry as it stands, kept live; `resync()` asks for it afresh.
const views = await watchViews({ client, id, onChange: drawViews, signal });

// A UI that draws more than the transcript says so, so an extension can tell which UIs are attached
// (a prompt needs one that draws prompts). It is sent as `ui` on every connection and counts while
// the watch is open; without it the watch is a UI that draws the transcript only.
const capable = await watchViews({
  client,
  id,
  onChange: drawViews,
  signal,
  capabilities: {
    catalogue: { major: 1, minor: 0 },
    components: ['row', 'badge'], // the extended components it draws; core ones are implied
    surfaces: ['status', 'panel'], // the optional surfaces; `transcript` is implied
    sources: [],
    input: ['key', 'text'],
  },
});

// Commands to a node are typed calls of the contract's routes: no wrapper.
const { ended } = await client.call('cancelNode', { id, node }); // false: the kill was sent, the process may still run
```

An extension's live frames (images) are read with `followFrames`, which is not a channel: nothing is
stored, so there is no cursor and no reconnect, and a UI that wants frames again opens it again and
sees what comes after. It resolves once the server accepted the request (a refusal is thrown there)
and yields `{ header, bytes }`; a reader that is slow is held back by the body and the server keeps
only the newest frame of each stream for it. The body is hostile input: a header over 1,024 bytes, a
payload over 2 MiB or a length of zero is refused before anything is allocated, and so are a body that
ends inside a frame, a header that is not JSON or not a frame header (a media type outside JPEG, PNG
and WebP, a `seq` that is not a whole number), a frame of a stream that was not asked for and a `seq`
that does not rise (`LiveFrameError`, its `reason`). The bytes are not checked against the media type:
whoever draws them decodes them as hostile. It works with a gateway client too.

```ts
import { followFrames } from '@sheavly/client/live/follow-frames.helper';

const frames = await followFrames({ client, id, streams: ['browser.page'], signal });

for await (const { header, bytes } of frames) draw({ mediaType: header.mediaType, bytes });
```

| Module        | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `approvals/`  | `watchTreeApprovals`: a conversation's approvals from the tree channel, each with the node that asked (`TreeApproval`); `answerWhileWaiting`: an answer to an approval that no longer waits is done, not a failure                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `client/`     | `createClient`: a client built from `API_ROUTES`, every call typed and parsed, with a token or, in a page, through a gateway with none (`gateway: true`); `createPublicClient`: one with no token, for the public routes only; `verifyServer`: proves a server holds the token without ever sending it; `migrateStored`: migrates a stored conversation to the channel layout, re-sending the call (after a pause) when the fetch gives up waiting for the server's answer, reporting a `has_channels` answer after such a timeout as `migrated` with `afterTimeout`, and reporting progress; `subscribeChannels`: the frames of the channels a subscription follows, resumed from each channel's cursor after a drop                                                                         |
| `attach/`     | `attachChannels`: a running conversation read from its start: the tree and its main agents' channels replayed in the order they happened, each entry with the tree around it, then the live frames of the same subscription; `loadEarlier`: the entries before a replay that began at a tail, a page at a time                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `nodes/`      | `followNode`: one node's channel as entries, from a position to its `closed` entry, across reconnects; its optional `onLive` is told of the channel's live frames (an item started, a message's text grown) in order with the entries                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `usage/`      | `watchUsage`: what a conversation has used, per node and in total, kept live from its snapshot and the usage channel, across reconnects; the backend counts it and the client only holds what it says. `watchNodeUsage` is the same for one node's record. A one-off look is the typed call `getUsage`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `views/`      | `watchViews`: a conversation's views kept live from the views channel's snapshot and entries, across reconnects: `views()`, `ended` and `resync()`; its optional `capabilities` (`AttachedUiCapabilities`) is sent as `ui` on every connection, unchecked by the client (the server's schema refuses a bad one), and `subscribeChannels` takes it too; an entry that does not fit asks for the snapshot again, and `onFrame` hands the schema-parsed snapshot and entries to a UI runtime's feed (`docs/design.md` shows the adapter)                                                                                                                                                                                                                                                         |
| `tree/`       | `watchTree`: a conversation's tree kept live from its snapshot and the tree channel, across reconnects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `live/`       | `followFrames`: the live frames of up to four streams of a conversation (`QUERY /live`), decoded from the length-prefixed binary body as `{ header, bytes }` with every length bounded before it is allocated; `FollowedFrame` (type); its `LiveFrameError` (`errors/`) says how a body broke the wire format                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `attachment/` | `inlineAttachment`: a small file as a prompt's inline `attachments` entry (base64); `attachmentReference`: a file already uploaded, named by its reference. Uploading and downloading are `client.upload` / `client.download` (below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `extension/`  | `ExtensionActionCaller` (type): the actions of one extension of one conversation, as `client.extension({ id, name })` gives them: `call(action, body?, { schema?, signal? })`, the answer an optional caller schema parses (also `ExtensionActionOptions`, `SendAction`); the class that implements it is internal                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `errors/`     | `RefusedError` (the backend's `code`), `AttachmentRefusedError` (a `RefusedError` for a refused file, its `reason` one of `payload_too_large`, `unsupported_type`, `invalid_attachment`, `quota_exceeded`; a failing disk stays a plain `storage_failed`; only on the upload and download routes), `InvalidParamError` (a conversation id or attachment reference that is not a UUID, or an extension or action name that is not a kebab name, thrown before any request), `AnswerError` (an answer off the contract), `StreamLostError` (a stream it gave up reconnecting), `AnswerTooLargeError` and `RedirectedError` (a public route's answer over 4 KB, or a redirect), `VerifyTimeoutError` and `EmptyTokenError` (from `verifyServer`), `MigrationTimeoutError` (from `migrateStored`) |
| `testing`     | `fakeServer`: a `fetch` that answers the routes as a UI's test says, checked against the contract, applying the real rules a test relies on (an upload over the route's `rawBody.maxBytes` is `413 payload_too_large`, the Content-Type is lower-cased without parameters, a download's name is encoded as the backend does); `setUpTestProfile`: a real backend given a default profile with one fake `openai` model through its own API                                                                                                                                                                                                                                                                                                                                                     |

## Docs

- [Design](docs/design.md): the calls, verifying a server (the token is never sent during it, and
  only a verified server may be sent it), errors, testing a UI on the fake, running in a browser
  (no `node:` import), other languages.
