# The API

How a UI in another process talks to the harness: over HTTP, to the conversations a
`Conversations` (`@sheavly/host`) keeps. The routes add nothing to what an in-process UI gets by
calling `Conversations` itself; they turn requests into calls and results into responses. They
live in `src/api/`, one handler per route of `API_ROUTES` (`@sheavly/protocol/api/`): the table
gives each its method, path and body schema, `ApiHandlers` makes a missing handler a type error,
and a test fails for any route the app doesn't serve. A UI calls them with `@sheavly/client`'s
client, built from the same table.

## Routes

Every route is under `/conversations`, `/stored-conversations` (the ones kept on disk, live or
not), one of the setup roots listed below, or is `/health` or `/handshake`. Every request carries
`Authorization: Bearer <token>`, except `GET /health` and `QUERY /handshake`, which answer
without one (the contract marks them `public`; every other route needs the token).

| Request                                                                       | Answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /health` (no token)                                                      | `{ status: 'ok', serverVersion, protocolVersion }`: that Sheavly runs here and the two versions it reports, nothing else                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `QUERY /handshake`, `{ nonce }` (no token)                                    | `{ protocolVersion, proof }`: the proof that the server holds the token and is this instance, for that nonce (see "The handshake" in the protocol's contract doc)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET /conversations`                                                          | `{ conversations }`: each live one, oldest first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `POST /conversations`, `{ messages?, workspace?, profile?, model?, effort? }` | `201 { id }`: a new conversation, continuing `messages`, in `workspace` on `profile`, starting on `model` (an id or a name) and reasoning effort `effort` (`low`, `medium`, `high` or `extreme`); both for this conversation only, not remembered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `GET /conversations/:id`                                                      | its run: workspace, models, trust, the permission mode, the working root                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `PUT /conversations/:id/model`, `{ id }`                                      | `204`: one of its models, by id, from the next model call                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `PUT /conversations/:id/title`, `{ title }`                                   | `204`: the title the conversation has from now on, which an automatic title never replaces ([a conversation's title](#a-conversations-title)); a bad title is `400 bad_request`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `POST /conversations/:id/prompts`                                             | `200 { status, node, messageId, queued }` at once: the prompt `started`, or waits in the queue (`queued`) while the conversation is busy; either way `messageId` is the user message it is, which the queue's updates and its run carry; `node` is the agent whose channel carries the run ([commands to a node](#commands-to-a-node))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /conversations/:id/yield`                                               | `200 { accepted }`: the running prompt ends at its completion point, background work left running; false when idle or stopping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `GET /conversations/:id/queue`                                                | `{ queued }`: the lines waiting to start; kept across a restart, outside history, and never started by reopening                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `PUT /conversations/:id/queue`, `{ queued }`                                  | `204`: replaces the waiting lines whole; they start in their new order. A line kept keeps its id; the ids of the lines left out arrive as `dropped` on the `queue_changed` it makes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `QUERY /conversations/:id/subscribe`, `{ subscriptions, approvals?, ui? }`    | channels (a node's, or the conversation's tree, usage or views), as SSE: the stored history each position asks for, then what is stored next ([following channels](#following-channels))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `QUERY /conversations/:id/live`, `{ streams }`                                | live frames (images an extension pushes) of one to four streams, as `application/octet-stream` length-prefixed frames, the newest one when the reader is slow, never stored or replayed ([live frames](#live-frames))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `GET /conversations/:id/tree`                                                 | the tree as it stands: every node, ended ones included, every approval waiting, and the cursor to follow the tree channel from ([the tree](#the-tree))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `GET /conversations/:id/usage`                                                | what the conversation has used: the total of every model call and each node's own, with the cursor to follow the usage channel from ([usage](#usage))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST /conversations/:id/stop`                                                | `204`: the running prompt stops; history stays valid                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST /conversations/:id/nodes/:node/cancel`                                  | `{ ended }`: the node is cancelled, whatever its kind; `ended` says whether it has exited ([commands to a node](#commands-to-a-node))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `POST /conversations/:id/nodes/:node/messages`, `{ text }`                    | `204`: the main agent is sent the text as the user, at its next model call ([commands to a node](#commands-to-a-node))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `POST /conversations/:id/extensions/:extension/:action`, any JSON value       | any JSON value: what an action an extension of the conversation serves answers, both sides validated by the extension's own schemas ([extension actions](#extension-actions))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `POST /conversations/:id/approvals/:approval`                                 | `204`: the waiting approval is answered                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `GET /conversations/:id/messages`                                             | `{ messages }`: the history, valid to continue from                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `QUERY /conversations/:id/skills`, `{ search? }`                              | `{ skills }`: what a prompt can run, for a `/` menu                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `POST /conversations/:id/attachments?name=`, the file's bytes                 | `201 { attachment, mediaType, name?, bytes, facts? }`: one file stored in the conversation, its `Content-Type` the file's media type; up to 32 MiB ([files](#files))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `GET /conversations/:id/attachments/:attachment`                              | the file's bytes, as a download with the type stored for it ([files](#files)); `HEAD` too                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `DELETE /conversations/:id`                                                   | `204`: its prompts, tasks and processes stop; it's gone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `QUERY /stored-conversations`, `{ search?, workspace?, profile? }`            | `{ conversations }`: every folder's and profile's, or those a title matches or that belong to one                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `POST /stored-conversations/:id/reopen`                                       | `{ id }`: a kept one is live again, from its history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `DELETE /stored-conversations/:id`                                            | `204`: a kept conversation is deleted for good, with its histories, channels and outputs; nothing is kept to restore it. A live one, or one being reopened, is `409 conversation_live` (close it first); one not kept, a second delete included, is `404 not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `PUT /stored-conversations/:id/title`, `{ title }`                            | `204`: a kept conversation has the title from now on, which an automatic title never replaces; its `updatedAt` stays, and a reopen shows the title. A live one, one being reopened or one being closed is `409 conversation_live` (rename it with `PUT /conversations/:id/title`); one not kept is `404 not_found`; a bad title is `400 bad_request`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `POST /stored-conversations/:id/migrate`                                      | `{ outcome, reason? }`: a conversation stored before the channel layout is given its channels and, when its index is readable and no history is damaged, a `format.json` at version 5; one whose `history.jsonl` or `agents/<session>.history.jsonl` holds a notice in a shape an older version wrote has that file rewritten once, the original kept beside it as `<history>.before-5`; one with agent channels of the earlier form also has them rewritten in place, with `channels.before-items/` (the originals) and possibly `channels.unreadable.json` created; one whose `index.json` still holds the older key `mode` has that key renamed `effort` and every other field kept (its `updatedAt` too), and nothing else changes (`outcome`: `migrated`, `has_channels`, `nothing_to_migrate` or `failed` with a closed `reason`, which is also what a conversation that has channels reports when its item model step fails, where it used to report `has_channels`; a failure leaves no channels and is retried by the next call). A live one, or one being reopened, is `409 conversation_live`; one not kept is `404 not_found`; a repeated call joins the migration that runs |
| `GET /stored-conversations/:id/migrate`                                       | `{ state: 'idle' }` or `{ state: 'running', phase: 'planning' \| 'writing', done, total? }`: how far the migration of a kept conversation is, in channels; one not kept is `404 not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

### Setting the backend up

A first run has no profile, so `POST /conversations` answers `409 not_set_up` until a profile has a
model that can be used. A UI sets that up with these routes, and nothing in the user's folder needs
editing by hand. Every id is a lowercase UUID the client makes (`crypto.randomUUID()`), so a `PUT`
is safe to repeat; a name is a label for people. A profile is the user's setting (work, personal):
its models and keys are its own, and a conversation sees only its profile's.

| Request                                                                 | Answer                                                                          |
| ----------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `GET /setup`                                                            | the home folder, profiles with models, the default and global terminal settings |
| `PUT /terminal-settings`, `{ reducedMotion?, bell? }`                   | `204`: replaces global terminal preferences                                     |
| `GET /adapters`                                                         | what each adapter takes, as JSON Schema, with its secrets marked                |
| `GET /setup/models`                                                     | model-first catalogue choices and their supported hosting routes                |
| `GET /profiles/:profile`                                                | one profile; `ready` says a conversation can start on it                        |
| `PUT /profiles/:profile`, `{ name }`                                    | `204`: made or renamed                                                          |
| `DELETE /profiles/:profile`                                             | `204`: gone with its models, keys and conversations                             |
| `PUT /default-profile`, `{ profile }`                                   | `204`: where nothing else is chosen                                             |
| `QUERY /workspace-profiles`, `{ workspace }`                            | `{ workspace, profile?, bound }`: what a folder runs on and why                 |
| `PUT /workspace-profiles`, `{ workspace, profile }`                     | `204`: the folder always runs on this profile                                   |
| `POST /workspace-profiles/unbind`, `{ workspace }`                      | `204`: the folder runs on the default again                                     |
| `QUERY /trusted-workspaces`, `{ search? }`                              | `{ workspaces }`: each trusted folder, when, and `trusted`, `changed` or `gone` |
| `POST /trusted-workspaces`, `{ workspace }`                             | `204`: its `.sheavly/` hooks run as they are now                                |
| `POST /trusted-workspaces/revoke`, `{ workspace }`                      | `204`: they stop running; also for a folder that is gone                        |
| `QUERY /permissions`, `{ workspace }`                                   | `{ workspace, mode, allow, builtIn }`: what `run_command` may do in the folder  |
| `PUT /permissions/mode`, `{ workspace, mode }`                          | `204`: `ask`, `always_ask` or `allow_all`, from the next command of every run   |
| `POST /permissions/allow`, `{ workspace, entry }`                       | `204`: the command runs without asking in that folder from now on               |
| `POST /permissions/revoke`, `{ workspace, entry }`                      | `204`: it asks again; one that was not allowed is fine                          |
| `QUERY /profiles/:profile/models`, `{ search? }`                        | `{ models }`: by name, adapter or provider-side model                           |
| `GET /profiles/:profile/models/:model`                                  | one model, its key state and whether it is `usable`                             |
| `PUT /profiles/:profile/models/:model`, `{ name, adapter, definition }` | `204`: checked by its adapter, never with a secret                              |
| `DELETE /profiles/:profile/models/:model`                               | `204`: the model and its key                                                    |
| `PUT /profiles/:profile/credentials/:model`, `{ secrets }`              | `204`: write-only, replaces the model's secrets                                 |
| `DELETE /profiles/:profile/credentials/:model`                          | `204`: forgets the secrets, keeps the model                                     |
| `POST /profiles/:profile/credentials/:model/check`                      | `{ status }`: one tiny call with the stored key                                 |

- **A key is write-only.** No route answers with one, and no error, log line or stored file other
  than the profile's credentials holds it. A model's `credential` is `missing`, `set` or
  `not_needed` (its adapter has no secret): never the value.
- **Access is handed out only on this machine.** A key, a grant of trust, and a looser permission
  are what make the backend run something on the caller's say-so. Listening on `127.0.0.1`, `::1`
  or `localhost` is fine; on any other address, the credential routes (set, forget and check),
  `POST /trusted-workspaces`, `POST /permissions/allow` and `PUT /permissions/mode` to anything but
  `always_ask` answer `403 forbidden`, so none crosses a network the backend can't vouch for.
  Taking access away (forgetting a key, revoking trust or a command, choosing `always_ask`) and
  looking are never refused. `SERVER_ALLOW_REMOTE_SETUP=true` allows it, which belongs only behind
  TLS.
- **A model is checked before it is stored.** Its adapter refuses fields it doesn't have and a
  key where a model's fields go (`422`, saying which field and never quoting a value).
- **Setup is model-first.** `GET /setup/models` returns `{ models }`, each with a display name,
  `identity` and supported `hosts`. A host names its registered adapter, editable defaults and
  fixed native-model fields. The app owns these suggestions; the provider registry has no model
  defaults. Routes are filtered by available adapters. Custom models can still use any registered
  adapter through the existing schema-based forms.
- **Azure routing follows the endpoint protocol.** The DeepSeek preset uses `azure-chat` for
  `/models/chat/completions` with plain-reasoning replay enabled. GPT Responses routes remain
  `azure-openai`, and Claude Messages routes remain `azure-anthropic`. Selecting a model does
  not make a Chat endpoint speak Responses.
- **Identity is separate from hosting.** The model API accepts optional `identity: { model,
family? }` alongside `name`, `adapter`, `definition` and `pricing`. It is kept outside adapter
  fields on disk and on reads. Known catalogue models reject incompatible adapters and mismatched
  native model IDs; Azure deployment names remain configurable. This is chosen identity, not a
  verified cloud inventory. A model's identity is optional.
- **Usage is reported, and cost is estimated.** What a conversation has used, per node and in
  total, is read from `GET /conversations/:id/usage` or the `usage` channel ([usage](#usage)); the
  conversation's details carry none. Each model call produces a `usage` event. Null token counts
  and unpriced calls are explicit.
  The model API also accepts optional `pricing` metadata: `input`, `output`, `cacheRead` and
  `cacheWrite`, all in USD per million tokens. It is not sent to the adapter. A conversation
  captures configured prices when its providers are built; saved cost estimates are never
  recalculated on resume. The backend does not fetch prices or claim these are invoices.
- **A model can say it takes no images.** The model API accepts an optional `native`, the media
  types the model takes as they are (`[]` for a text-only model), kept outside the adapter's
  fields. The backend narrows its adapter's list with it when it builds the provider, so such a
  model is given text and placeholders; it never adds a type the adapter cannot send. **A
  text-only model must set `native: []` in its model file,** unless its `identity.model` is one
  the setup catalogue marks text-only (`native: []` on its `SETUP_MODELS` entry, which fills in for
  a file with no `native`): without `native` the adapter's full image list applies, since the
  backend cannot otherwise know which models see images.
- **The agent is told how large a context it has, and a person chooses it.** The model API accepts
  an optional `contextWindow` (any positive number of tokens up to 10,000,000), kept outside the
  adapter's fields
  like `pricing`. Every UI offers the same two sizes to pick from, "300k" (300,000) and "1M"
  (1,000,000), rounded and not a provider's exact window (`CONTEXT_WINDOW_CHOICES` in the
  protocol); the backend itself takes any size, so a model can have a different default. A model
  that sets none gets 300k, since the backend can't know what a deployment or gateway really
  serves. The choice is for cost: it is what the agent paces itself by, not a limit on what the
  provider accepts or charges, so a larger context is used only if the work needs it. The GPT-6
  models price a prompt over 272k input tokens higher, which 300k does not avoid. Only a
  deployment that really has the 1M window should use it. The window is captured when the
  conversation's providers are built, follows the model switch, and goes on each `usage` event as
  `usage.contextWindow`, for a UI to show against the tokens. The agent's own line is never in a
  channel or the history: see the loop's [context usage](../../../packages/loop/docs/run.md#context-usage).
  Each node's record in the usage has a `context` (`used`, `cached`, `window`): its latest
  call's input plus output, how much of it the cache served, and that call's window. Unknown counts
  or windows are omitted, not zero. Switching models changes the window without summing earlier
  calls or sub-agents. Before its first call the main agent's record already holds the window the
  call will use (the `CONTEXT_WINDOW` / `backend.context-window` override, else the model's, else
  the default) and no `used`, with `calls` 0.
- **Deleting a profile deletes its conversations.** There is no undo, so a UI should ask first.
- **Terminal preferences are global to the user.** `GET /setup` returns `terminal` when stored
  in `config.json`. `PUT /terminal-settings`, `{ reducedMotion?, bell? }`, replaces those preferences
  and answers `204`. It requires the usual bearer token and neither grants access nor changes a
  model or credential. Reads never write. The terminal reads the value from `GET /setup` when
  opening an interactive chat or its settings menu, and applies it to all profiles, including
  resumed conversations.
  Both fields are optional booleans; the bell is off by default.
- **A folder is named by its path**, in the body (a UI knows the path; the config keeps a hash of
  its real path, so a symlink or a trailing slash is the same folder). It is checked as a
  conversation's workspace is (see "Several conversations at once"), so a folder that couldn't be
  worked in can't be bound or trusted; only `revoke` takes a path that no longer exists.
- **A folder runs on** the profile it is bound to, else the default (`QUERY /workspace-profiles`
  says which: `bound`). A binding to a profile that was deleted counts as none.
- **A folder's permissions are the user's, not the repo's.** They are in `permissions/` in the
  user's folder, shared by every profile, and `run_command` reads them on every command, so
  `PUT /permissions/mode` and `POST /permissions/allow` apply to the conversations already running
  in that folder, and `GET /conversations/:id` reports the mode as it is now. `QUERY /permissions`
  lists the user's own entries (`allow`, which `revoke` can remove) apart from the read-only
  commands every folder has (`builtIn`, which it cannot). Asking about a folder writes nothing.
- **Trusting a folder makes its `.sheavly/` hooks run**, which is code from the repo, so it is the
  user's call and asks the same locality as a key. It trusts the hooks as they are now: a later
  change to `.sheavly/` makes the entry `changed` and the hooks stop until it is trusted again.
  The trust is kept outside every repo, so a repo can't trust itself.

Bodies are the protocol's schemas (`@sheavly/protocol/server/`), validated with the same objects a
client parses with. A prompt is `{ text }` (`/<name>` mentions run skills) or `{ parts }` (exactly
the skills picked), never both.

Methods follow what each request is. A read with no input is `GET`; a read with input is `QUERY`
(RFC 10008: safe, idempotent, with a body), never a query string: a filter, a search or a resume
point is a typed body (the subscription's channels, the skills' search). Setting a value is `PUT` (the
model: sending it twice is the same as once); anything else that changes state is `POST` or
`DELETE`, so no client or proxy retries it on its own. Each route of `API_ROUTES` declares whether
it reads or changes, and its type allows only the methods that fit; adding one is "A route" in
`.agents/skills/sheavly/extending.md`.

`DELETE /stored-conversations/:id` deletes a kept conversation for good: its index entry, the stream an
earlier release left, if any, histories (the main agent's and every sub-agent's), channels, queue and kept command output all go
with its folder, and nothing is kept to restore it. The backend finds it under whichever profile
and folder it was kept, so a conversation of any profile is deleted from there. A conversation that
is live, or is being reopened, is refused with `409 conversation_live`, because it can still write:
close it first with `DELETE /conversations/:id`, then delete it. The route is not idempotent in
its answer: a second delete of the same id is `404 not_found`, as is an id nothing keeps, and so
no client or proxy retries it on its own. A reopen and a delete of one id never overlap: a delete
that arrives while the reopen runs is refused. A reopen that arrives while the delete is still
checking wins, and the delete is refused as being reopened; one that arrives once the removal has
started waits for it and then answers `not_found`. A delete that cannot remove the folder answers
`507 storage_failed`. The folder's contents are removed first and its `index.json` last, so a
failure partway leaves the conversation listed, with whatever was not removed, and the delete can
be asked again.

`POST /stored-conversations/:id/migrate` makes a stored conversation current through the format
chain (`makeCurrent`: the host runs no migration of its own), as every first access of it does, and
does nothing else: the conversation is not reopened and no
agent, history entry or repair is added, and its stream and outputs stay as they were, and so do its
histories but for one thing: a history with a notice in a shape an older version wrote (a task
snapshot with no `kind`) is written again once by the format chain's last step, with every other line
as it was, `seq` and the number of lines included, and the original kept beside it as
`<history>.before-5` (a second name of the same bytes, or a copy on a file system that cannot link,
kept until it is removed); a history with a damaged line is left alone; its
`index.json` keeps every field, so its `updatedAt` and its place in the listing stay, the one change
being that an index written by an older version, which holds `mode`, is rewritten with the same value
as `effort`; `channels/` is added to, and
`format.json` (`{ "version": 5 }`) is written when the format chain converts the conversation, as it is
at the first access of one that is not current (every conversation with a readable index, since an
index already in today's shape only moves the version; a folder with no index and no history is not
stamped, one with a damaged index stays at 3 and is looked at again at each call, one with a damaged
history stays at 4, and an index that cannot be rewritten leaves the conversation at 3 and open; a
history that cannot be rewritten refuses the conversation, as the item model step's failure does); the chain also moves the conversation's agent channels
of the earlier form to the item form at that access, so those channels are REWRITTEN in place (the
originals are kept in `channels.before-items/`; a channel that cannot be read stays as it was and is
named in `channels.unreadable.json`). A conversation that has agent channels and no tree is given
its tree (`channels/tree.jsonl`, built from its old stream and the channels it has, which are not
changed) and counts as `migrated`. It answers `{ outcome, reason? }`, read from what the chain
reported: `migrated` (the upgrade began below the channel layout, in this call or in one this call
joined: the conversation was given its channels or its tree), `has_channels` (the chain gave it
none: it was current already, or only a later step ran), `nothing_to_migrate` (it has no channels
at all) or `failed`, whose `reason` is a closed code (a store's, or `unexpected`) and never a
message, a path or text of the conversation; a call that fails on storage leaves everything as it
was, so the next call tries again.

A conversation the chain stops below the latest version because a step that is not optional
cannot run for it (it has no input, or a read it needs was refused) is REFUSED, not opened in an
old form: `507 storage_failed` with one line (`Conversation <id> is stuck at format <n>: step
<name> cannot run for it (it has no input, or a read was refused), so it was not opened; earlier
steps may already have run; run` and then the command `sheavly conversations migrate`, `or fix the
conversation and try again`), as a conversation newer than
the program or a step that failed is refused (the closed reason in the server log's `conversation.format_refused` is
`not_current`, `newer_version`, `upgrade_failed`, `step_check_failed` or `unreadable_version_file`).
The stuck forms are a stream that is empty, cut off, or whose first line is no entry, a stream with
no index entry to build channels from, a version-1 conversation with channels and no stream to
build its tree from, a channels folder that cannot be listed, a history with a damaged line, and a
history that is a symbolic link; the step the line names is the one that cannot run. A stream file
of 0 bytes or with one torn line beside an index and no channels, and a stream-only conversation
with no readable index entry, are refused too, where the earlier host migration answered
`nothing_to_migrate` (the census found none on the maintainer's machine). Listing
(`QUERY /stored-conversations`, `GET`) and delete still work on a refused conversation, and so does
repairing it (the refusal is remembered while the files it read are unchanged, and asked again
once one changes or after a minute). A step that is optional (the index's `mode` to `effort`) is
no reason to refuse: an index in no known shape, a damaged one or none leaves the conversation at
version 3 and open. The same line answers a `migrate` of a refused conversation, and `sheavly
conversations migrate` prints it. A conversation with channels and no readable tree (a half form,
or a damaged tree channel) is not refused: it opens with no sessions (an empty log), its history
intact, and the log says `restore_gaps` with `no_usable_tree:1`.

A live conversation, or one being reopened, is `409 conversation_live`; one nothing keeps is
`404 not_found`. A close, a delete or a rename of the id that began first is waited for. A call
while a migration of the id runs joins it and gets its answer (a first migration of a very long
conversation takes minutes, longer than Node's `fetch` waits for response headers, so a client asks
again), and a reopen, a delete or a rename that comes after waits for it. The upgrade is logged as
every first access of a conversation is (`conversation.format_upgraded`, `conversation.format_refused`,
`conversation.format_step_skipped`), and a migration that failed on storage as the
`conversation.stored_channels_problem` warning with code `migration_failed` and the closed reason.
`GET /stored-conversations/:id/migrate` reads how far it is without changing anything: `{ state:
'idle' }`, or `{ state: 'running', phase, done, total? }` with `phase: 'planning'` (no `total`) and
then `'writing'`, where `done` of `total` counts the units of the step that gives the conversation
its channels or its tree (the chain's own counts). An id nothing keeps is `404 not_found`.

`GET /conversations/:id` is what the backend reports about the run it built (the host knows
nothing of workspaces or models): a conversation that reports nothing answers `not_found`.

### A conversation's title

`GET /conversations`, `GET /conversations/:id` and `QUERY /stored-conversations` all return each
conversation's `title`, so a list can tell conversations apart. It comes from the first prompt:

- **The first prompt titles it, once.** The title is the first line of what the user typed that
  has something in it, with escape sequences and control characters removed, white space
  collapsed, and cut at a word boundary to 80 characters. Characters that draw nothing (fillers,
  variation selectors) are removed too. Only the first 4,096 characters of a prompt, and the
  first 1,000 of a line, are read, so a prompt whose first 4,096 characters hold nothing to title
  has none. A later prompt does not change a title, and neither does reopening a conversation
  that has one.
- **What was typed, not what the model read.** A prompt that mentions skills, or sends `parts`, is
  titled from the text the user typed, a skill shown as `/name`: a prompt that is only a skill
  mention is titled `/name`. The skill's own text never becomes a title.
- **A conversation started with `messages`** is titled from the first `user` message among them
  (an assistant message never is), when it starts. One with no user message among them, or
  whose first user message has nothing left to make a title of, is `Conversation` until its
  first prompt.
- **`Conversation` until then.** A conversation with no prompt yet is titled `Conversation`, and
  so is one whose first prompt has nothing left to make a title of (only control characters): the
  next prompt titles it. So is one that was reopened with no prompt yet: its first prompt titles
  it.
- **Older conversations** were stored with the title `Conversation`. One is titled when it is
  reopened, from the first user message of its history (or by its first prompt when the history
  holds none); one that is never reopened keeps `Conversation` in the list.
- **A client can rename a live conversation** with `PUT /conversations/:id/title`, `{ title }`
  (`204`). A title is one line of plain text, not blank, with no character that draws nothing
  (fillers, variation selectors, the combining grapheme joiner), and at most 80 characters
  counted as code points. A title that is not one is refused with `400 bad_request`, never
  trimmed or rewritten (leading and trailing spaces are accepted as given), and the answer does
  not repeat it. A character that draws nothing includes the emoji presentation form of a symbol
  (a variation selector, such as the heart with its emoji form) and a zero-width joiner, so such
  an emoji, and a ZWJ sequence, must be sent without them; a plain emoji such as a rocket is
  accepted. An id no live conversation has is `404 not_found`: a conversation that is only
  stored is renamed with `PUT /stored-conversations/:id/title` (below). Two renames in a row
  leave the last.
- **A client can rename a stored conversation** with `PUT /stored-conversations/:id/title`,
  `{ title }` (`204`), under the same rules for a title, and the same body schema: a bad title is
  `400 bad_request`, never repeated. The conversation's index takes the title and `titleSource`
  becomes `user`, so no automatic title replaces it, and a reopen shows it on the conversation
  and in its list. Unlike a live rename, it does not change `updatedAt`: a name is not activity,
  so a conversation renamed while stored does not become the latest one for `--resume`, while a
  live rename, which the conversation's own keeper writes, does move it. A conversation that is
  live, being reopened or being closed is refused with `409 conversation_live`, because its keeper
  writes the index and a second writer would race it: rename it with
  `PUT /conversations/:id/title`. An id no profile keeps, and a malformed one, is `404 not_found`.
  The backend finds the conversation under whichever profile and folder it was kept. Two renames of
  one id run one after the other and the last wins, both `204`. A reopen that arrives while one
  runs waits for it and then shows the new title; a rename that arrives while a reopen runs is
  refused as `conversation_live`. A rename and a delete of one id resolve in the order they began:
  a rename that began first answers `204` and the delete then removes the conversation; a delete
  that began first removes it and the rename answers `404 not_found`. A write that fails answers
  `507 storage_failed` and the rename can be asked again.
- **A title a user chose is not replaced.** A rename before the first prompt is not undone by it,
  and no automatic title (a first prompt's, the one a reopen takes from the history) replaces it,
  even when it is exactly `Conversation`. The title is stored with the conversation, so it
  survives a close and a reopen. `QUERY /stored-conversations` says where a title came from as
  `titleSource` (`default`, `prompt` or `user`); an entry stored before that has none, which is
  read as `default` for the title `Conversation` and `prompt` for any other. The list and the
  details of a live conversation do not carry it. The source is kept in the stored index: a
  release that does not know the field and rewrites the index drops it, after which a title is
  read as one made from a prompt (or as the default when it is exactly the default), so a name
  given on a newer release can then be replaced by an automatic title.
- **A title can hold a secret** the user typed, so it is never written to a log or put in a
  notification: those name a conversation by its id.

`QUERY /stored-conversations` searches the title ignoring case, so a search finds a conversation
by the words of its first line.

### Several conversations at once

One backend serves any number of conversations, each in its own folder on its own profile, and
several in one folder. A start says where (`workspace`, `profile`); what it leaves out is decided
once, then fixed for the conversation's life and kept with it:

- **`workspace`** is an absolute path to an existing folder (symlinks followed; the backend's own
  folder, `WORKSPACE_ROOT`, when omitted). It is refused (`422 bad_request`) when it is not
  absolute, not there, not a folder, the root of a file system, the home folder (the agent can
  change everything inside its workspace), or holds or sits inside the folder where profiles and
  keys are kept.
- **`profile`** is a profile's id. Left out, it is the profile the folder is bound to, else the
  default. An id no profile has is `422 bad_request`, and no profile at all is `409 not_set_up`.
- **Where it is kept.** Under `profiles/<profile>/workspaces/<folder>/conversations/<id>/`, so a
  profile's conversations of different folders never mix, and a restart finds every one of them.
  `GET /conversations/:id` and `QUERY /stored-conversations` say which folder and profile each
  belongs to, and the stored query filters by either.
- **Reopening** puts a conversation back in the folder and on the profile it was kept with, not
  where a new one would go now. A folder deleted since is refused (`422`) and the conversation is
  kept.
- **What several share.** The file locks (edits to one file by any of them take turns, whichever
  profile each runs on). Everything else is its own: models, keys, sessions, history, channels and
  what the agent has read (an edit needs a read by the same conversation).
- **What they don't share yet.** Two conversations editing one file can still work from different
  views of it: the locks keep each write whole, not the two agents agreed.

## Files

A file reaches a conversation in one of two ways: inline in a prompt (`attachments`, base64, small
files, [see prompts](#streams)), or uploaded first and named by its reference. Both are stored by
the same host call, with the same checks (the conversation's attachment type for the media type
reads the bytes and says whether they are that type, and keeps the facts it read), the same quota,
and the same gate for the storing (one ingest at a time in a conversation, four in the host). An
upload's body is read before it takes its place in that gate, in a reader stage of its own, so the
network never holds an ingest slot.

**Upload.** `POST /conversations/:id/attachments?name=pixel.png`, the file's bytes as the raw body
and its media type as the `Content-Type` (parameters are ignored, the case is folded). `name` is
optional and held to the rules of every attachment name (one name, no path, no control or
direction-changing character); a bad one is `400 bad_request`. The answer is `201` with the record
the store keeps: `{ attachment, mediaType, name?, bytes, facts? }`, and a prompt names the file with
`{ "attachment": "<reference>" }`.

- **The body is bounded before it is read, and while.** At most 32 MiB (`MAX_ATTACHMENT_BYTES`). A
  `Content-Length` over it is `413 payload_too_large` at once, before the upload waits for its turn
  or a byte is read; a body with no length, or one that lies, is counted as it streams and refused
  with the same `413` the moment it passes the bound, the rest never read. When the length is
  declared and within the bound the buffer is reserved once (the file is held once, not as chunks
  and then again as a copy); a body with no length is gathered as chunks. The JSON cap (5 MB) does
  not apply here, and every other route that takes a body has its own (a test derives them from the
  contract and sends each one byte more, and sends a chunked JSON body past its cap).
- **The body is read in a stage of its own, before the upload takes an ingest slot.** A
  conversation reads one upload body at a time, and the host at most 8 at once
  (`MAX_CONCURRENT_BODY_READS`), first come, first served; a wait ends when the request goes away.
  A slow client therefore holds a reader, never an ingest slot or its conversation's turn: eight
  trickling uploads do not delay any prompt's files. A reader is held until the upload has its
  ingest slot, so the memory worst case is 8 bodies being read or waiting for an ingest slot plus 4
  being stored: 12 files of 32 MiB, 384 MiB. The bytes go to the store as they are: nothing is
  encoded to base64 and decoded again.
- **Waiting uploads are bounded.** An upload counts from the moment the host takes it up until it
  is stored or refused. One conversation holds at most 8 (`MAX_UPLOADS_PER_CONVERSATION`) and the
  host at most 64 (`MAX_UPLOADS_IN_FLIGHT`); a request past either is `503 busy` at once, before a
  byte of its body is read, and the client asks again shortly. A waiting upload has read nothing,
  so the cap is also the cap on sockets waiting for a reader.
- **A file is checked before it is stored.** A media type no attachment type takes is
  `415 unsupported_type`, before the body is read, and so is an upload to a conversation that keeps
  no attachments (`400 bad_request`) or whose storage has failed (`507 storage_failed`, as a
  prompt to it is refused: it keeps nothing more). Bytes that are not that type are
  `422 invalid_attachment`, as is an empty body. A conversation that holds as many files or bytes as
  it may answers `507 quota_exceeded`: the request is fine, and nothing smaller helps until files
  go, which is what deleting the conversation does. A failing disk is `507 storage_failed` with a
  fixed message (the cause is in the server's log). `quota_exceeded` and `storage_failed` share the
  status on purpose, since both are the server's lack of room, and a client tells them by `code`.
  `413` is only ever a request body that is too large.
- **A client that goes away stores nothing.** The upload's request signal stops the wait for a
  turn, the reading of the body and the storing of the file; a file stored as the signal fires is
  taken back. The signal of `@hono/node-server` fires when the connection closes before the answer
  is written, never when the body has been read, which tests over a real socket pin (a completed
  upload is not aborted by its own signal; one that disconnects mid-body or while the file is being
  stored leaves no file).
- **A file no prompt names stays.** The conversation owns it until the conversation is deleted:
  nothing collects an uploaded file that is never sent, and it counts against the quota.
- **Time.** An upload's body may go 10 seconds without a byte (`UPLOAD_IDLE_TIMEOUT_MS`), and the
  whole upload, from the request to the stored file and waiting for a reader included, may take 120
  seconds (`UPLOAD_TOTAL_TIMEOUT_MS`). Either is `408 request_timeout`, nothing kept. A file of the
  full 32 MiB must therefore arrive at about 2.2 Mbit/s (280 KB/s) or faster; a slower link sends
  a smaller file. The upload route alone has a longer request timeout than the 30 seconds of the
  others (`UPLOAD_REQUEST_TIMEOUT_MS`, 125 s, a little over the upload's own deadline), so a slow
  upload is told `request_timeout` by the route and not cut off by the socket.

**Download.** `GET /conversations/:id/attachments/:attachment` answers the bytes, and `HEAD` the
same headers with no body (the framework answers it from the `GET`). A reference that is not a
reference, one the conversation never had, one deleted, and one of another conversation are all the
same `404 not_found` with the same message, so a reference cannot be used to find out what exists.
The headers are fixed by what a stranger's bytes may do on the API's own origin:

| Header                         | Value                                                     | Why                                                                                                                                                                                                                                 |
| ------------------------------ | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Content-Type`                 | the media type stored for the file                        | verified against the bytes when it was uploaded, never what a request says now (a download request has none)                                                                                                                        |
| `Content-Disposition`          | `attachment; filename="<ascii>"; filename*=UTF-8''<name>` | a browser saves the file and never renders it; `filename*` is the percent-encoded name (`'()*` too), the source of truth; `filename` is a plain ASCII fallback with anything else, quotes, backslashes and controls replaced by `_` |
| `Cross-Origin-Resource-Policy` | `same-origin`                                             | a page of another origin cannot embed the bytes                                                                                                                                                                                     |
| `X-Content-Type-Options`       | `nosniff`                                                 | a browser never guesses a more dangerous type than the stored one                                                                                                                                                                   |
| `Content-Security-Policy`      | `sandbox; default-src 'none'`                             | a page opened anyway (an SVG, HTML) is inert: no script, no request, a unique origin                                                                                                                                                |
| `Cache-Control`                | `private, no-store`                                       | the bytes stay out of any shared or later cache                                                                                                                                                                                     |
| `Content-Length`               | the size of the bytes read                                | the client knows how much to expect; a record whose size is not the bytes' is answered `507 storage_failed` (fixed message), never a response of another length                                                                     |

A download is read whole before it is sent (at most 32 MiB), and is not held by the gate: a
conversation's uploads do not delay it. Nothing limits how many downloads run at once, so many
concurrent downloads of large files hold that much memory (known, not fixed here).

**Who can read it.** The API sets no CORS headers (`Access-Control-Allow-*`,
`Access-Control-Expose-Headers`), so a browser page of another origin can neither send the token
nor read an answer, `Content-Disposition` included: the API is for same-origin and non-browser
clients (the terminal, the editor, scripts). A browser front end on another origin is not
supported, and the `Cross-Origin-Resource-Policy` above says the same of the bytes.

**What is not here.** There is no route to delete one file and nothing expires an upload nobody
names: the way to get room back is to delete the conversation. A listing, a collection of files no
message references and an optional `DELETE` route are a follow-up. A failing store is logged on
each request that hits it, so a broken disk writes a line per request.

## Streams

The one SSE answer is the subscription's ([following channels](#following-channels)); what a
prompt does is read from the channels.

- **A prompt is answered at once.** `POST /prompts` never holds the request open for a run: the
  prompt `started`, or it waits in the conversation's queue while a prompt, or a run the
  conversation started itself for finished work, goes. The conversation starts each waiting line
  when what runs has ended, after the model has finished when the run waits on `await_tasks`
  (flow rules 3 and 4), and reads the run itself, so it runs whoever is connected. A client follows
  the main agent's channel and the tree with `QUERY /subscribe`, opened before it sends, for what
  the prompt does: the tree's `prompt_started` (with the `messageId` the answer gave, queued or
  not) and the main agent's `run_started` come before the run's entries, and the run's `done`
  ends it. A line refused or left out of the queue by a `PUT /queue` does not start. A line an
  edit leaves out in the moment it is already starting still starts, unless a stop reaches it
  first or it cannot start. A reader finds its prompt by id and never by its text (the tree's
  `prompt_started` and the main agent's `run_started` carry the id). A `parts` prompt, a line over 20,000
  characters or a 101st line to a busy conversation is refused with `409 cannot_queue`.
- **A client is told what the model cannot see.** `GET /conversations/:id` reports `model.native`:
  the media types the model in use takes as they are (`[]`: a model that sees no file, as DeepSeek
  V4 Flash does today), read from the live provider after the model's own list, so it is what the
  next call really does, and the answer after a `PUT /model` is the new model's. A file of another
  type reaches the model as text, or, for an image it cannot take, as a placeholder line. A prompt
  that carries an image the model cannot take is answered (`started`) with `attachmentNotices`
  (`{ attachment, name?, reason: "not_seen_by_model" }`, a fixed reason and never a path), and the
  tree channel's `prompt_started` carries the same list, judged when
  the line starts (so a queued line's answer has none, and a switch while it waits is taken into
  account). A file with a text form (PDF, spreadsheet, text) is never named. It warns and does not
  refuse: the prompt runs.
- **A prompt may carry attachments** (`attachments` in the body, inline base64 or a reference of
  the conversation's own file). They are checked and stored first, for a prompt that starts and for
  one that waits (its queue holds references only, so a refusal reaches the sender, not the run
  that starts later). A file the run cannot keep is refused before any history entry, channel entry
  or run exists, by its own code ([files](#files)): `415 unsupported_type` for a media type the run
  does not take, `422 invalid_attachment` for bytes that are not the file they claim or too many
  files or too much data, `404 not_found` for a reference that is not this conversation's,
  `507 quota_exceeded` for a conversation that holds as much as it may, `507 storage_failed` for a
  disk that fails; a prompt stopped (`PUT /stop`) while its files are stored is `400 bad_request`
  with a fixed message, and nothing of it is kept. A prompt that fails after some of its files were
  stored takes them back, so the quota is only spent by files a message or a queued line holds.
  The request closing stops the storing.
- **How big a prompt may be.** The prompt route reads a JSON body of at most 5 MB (`413
payload_too_large` past it, counted while the body streams and refused before it is parsed), so
  an inline file is for a small one, a screenshot: base64 is 4/3 of the bytes and the body is held
  as text and then decoded, so a larger file would be held three times over. A larger file is
  uploaded first and named by its reference ([files](#files)): its bytes never pass through a JSON
  body.
- A `done` on a channel carries no history; `GET /messages` has it.

A client leaving ends its subscription, never the prompt: a prompt runs to its end, and `POST /stop`
stops one. Closing the conversation (`DELETE`), or `serve.ts` calling `conversations.closeAll()`
when it stops, stops its prompts, tasks and processes.

## Following channels

`QUERY /conversations/:id/subscribe` follows the channels the server keeps for a
conversation, one log per node (the main agent's, each sub-agent's, a command's, a
service's) and the conversation's own channels, its tree, its usage and its views, as the
[wire model](../../../packages/protocol/docs/wire-model.md) describes them. The body is
`{ subscriptions: [{ channel, from }] }`: `channel` is a node's id, or `tree`, `usage` or `views`, and `from`
is `start`, `now`, `tail:<n>` (the last `n` entries of an agent's channel, the last `n` bytes of a
command's output), a cursor the client was given (what follows it) or, for the conversation's own
channels only, `snapshot`.

```bash
curl -N -X QUERY "$URL/conversations/$ID/subscribe" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"subscriptions":[{"channel":"<a node id>","from":"start"}]}'
```

It answers server-sent events: the stored history each position asks for, then each entry stored
after, in order, with none missed and none sent twice. A frame is one JSON `data` under one event
name, and has no `id`: one id cannot carry the cursors of several channels, so a client keeps each
channel's last cursor and sends them again as `from` when it reconnects.

- **`entry`**: an entry of a channel: `opened`, an agent's `updated` (the node as it is now), its
  completed items and its loop events (see below), a command's `output` (see below) and `closed`; on the tree channel, what
  it holds (`node_opened`, `approval_requested`, `queue_changed`, …).
- **`snapshot`**: for `from: snapshot` on the tree, usage or views channel, its view as it
  stands (the tree, the usage, or the views), first, with the cursor of the entry it covers up to;
  the entries after that cursor follow as `entry` frames.
- **`head`**: a channel asked from `now` opens with where it stands, the cursor of its newest entry,
  so a client that hears nothing before the connection drops can still resume after it.
- **`replayed`**: where the replay of a channel ended. A channel asked from `start`, a cursor or a
  tail sends its stored history, then this frame (`{ "type": "replayed", "channel", "cursor" }`,
  the cursor of the last entry replayed, none when there was none), then only what is stored or
  told after it: nothing before it is missing or comes again after it, even an entry stored while
  the history was being read. A channel that has ended sends it before its `end`. A request that is
  refused sends none. `now` sends the `head` frame instead, and `snapshot` none. A client that
  follows several channels knows a replay is complete once it has this frame of each, and can merge
  them by the order stamp (`compareEntryOrder`) before it goes on. It is an addition older clients
  that skip a frame of a type they do not know ignore, and one built before that rule cannot read
  a stream that holds it.
- **`live`**: what an item says as it happens and the channel does not store: an item started
  (`item_started`) or a message's text grew (`item_delta`). It has no cursor, and no `id` like every
  frame, so a client's last cursor for a channel is never one of its and a resume by cursor does not
  replay it. The server sends it for an agent's channel: a message's start and its text as it
  streams (coalesced in a 50 ms window), and a tool call's start. A subscription of such a channel,
  a resume by cursor included, is told the items in progress after its stored history, so a client
  that joins in the middle of a reply is shown what was said so far. A completed item is the stored
  entry's, not a `live` frame.
- **`end`**: one channel is over, and no more frames of it follow: `completed` (its `closed` entry
  was sent), `cut_off` (the client did not keep up with that channel, or the conversation's
  subscriptions hold as much as they may, and the client resumes after the `cursor` the frame
  carries) or `failed` (no more entries will come: storing the channel failed, or no writer has
  it). The other channels go on, and the stream ends after the last one. A conversation that closes
  ends its channels with their `closed` entries, which the client reads like any other.

What it serves is the channels the conversation stores: an agent's, a command's or a service's
(which carries its output between its `opened` and `closed` entries, see below) and the tree's,
usage's and views'. A
channel the conversation does not have is `not_found`: another
conversation's node, an unknown id, and the tree of a conversation that keeps none are all one
`404` with one message, so a request learns nothing about channels it cannot reach.

A request that claims to answer approvals (`approvals: true`, which needs the tree channel, where an
approval is seen) counts as someone who answers them for as long as its connection is open: a tool
that asks while one is connected waits for an answer. A conversation that has had an accepted claim
keeps a request waiting, with no timeout, while none is connected, and one that never had one
refuses it at once (see [Approvals](#approvals)). The claim counts from the moment the request is
received, before its history is read, and is given back whichever way the connection ends: the
client leaves, a refusal (`not_found`, a position, `too_many_subscriptions`) or a read that fails.
Only a claim that is accepted, once the subscription is open, makes the conversation count as
having had an approver: a refused claim leaves that as it was, so a request for a channel that does
not exist never makes later requests wait. It is a claim, not a check: any token holder may make
it. Answer with `POST /conversations/:id/approvals/:approval`. A conversation that closes ends the
tree channel's subscriptions as `failed` (its writer stopped; the channel is not closed, and a reopen goes on from
it).

A request that follows the views channel is a UI of the conversation, and `ui` says what it can
draw and take (`AttachedUiCapabilities`: `catalogue`, `components`, `surfaces`, `sources` and
`input`, every field required, no name twice). It counts from the moment its subscription has opened
until it closes (a refused or aborted request never counts), and the conversation's extensions are
told which surfaces, components and sources the UIs attached draw together
(`context.ui.presence()` and `onPresence`, [extensions](../../../packages/extension/docs/ui.md)).
A request without `ui` that follows the views channel counts as a UI that draws the transcript only.
`ui` with no views channel, or one the schema refuses, is `bad_request` (`400`) and counts
nothing. The terminal and the web UI do not send it yet. It never changes what the views channel
holds: a view is the same for every UI.

`ui` is a claim, like `approvals`, not a check, and what it counts can lag. The server keeps no
connection state: a client that died without a trace is noticed only when a write on its stream
fails or its socket resets. The stream writes a heartbeat comment every 15 seconds
(`HEARTBEAT_MS`), but a peer that vanished without a reset can stay counted until the operating
system's TCP retransmission timeout, about 15 minutes on Linux defaults (an estimate, not
measured). A UI that reconnects after a network drop counts twice for that long. So a UI that says
it draws `prompt` is a reason for an extension to ask, never proof that the question is seen. The
extensions' listeners run synchronously inside the subscribe request that changed presence, so a
blocking one stalls that request and the server cannot stop it; what a listener throws or rejects
with is reported through `onExtensionProblem` and never rethrown. Socket keepalive is not set here.

## An agent's run

An agent's channel holds its run, and the server always writes it in the **item form** (its
`opened` entry carries `format: 1`); the earlier form is only what older releases stored. One `item` entry for each completed item (a reply's text,
the model's reasoning, or a tool call with its result inside), in the order the items completed
and with the `messageId` of the prompt it answers, and the loop events that say what items do not
(`usage`, `turn_end`, `done`, `run_state`, `reasoning_activity`, `model_connection`, the notices,
`message_received`, `task_completed`, `run_failed` and the rest) as `event` entries. It stores no
`text_delta`, `reasoning`, `tool_call_started`, `tool_batch`, `tool_result` or `task_running`
event: an item holds what they said. A tool item that launched a node holds that node's id
(`task.nodeId`) and no result. An item too large for an entry (an entry is at most 64 KiB of JSON)
keeps its header and leaves out its result and then its input, or a reasoning item its replay
state, each saying how large it was (`omitted`). A conversation stored before, whose channels have
no `format`, has its agent channels moved to the item form when it is reopened (once; the original
is kept apart); one that could not be read stays in the earlier form, which older releases wrote,
and is served as it is: each loop event its session sent is an `event` entry (the event as the
conversation's log stored it, with its own `seq` and the `messageId` of the prompt it
answered). A reopened conversation goes on in a new channel for its main agent, in the item form. A channel of a form this release does
not know is served as `failed`, and a reopen leaves it as it is. Either way the entries are in the
order they happened and numbered with the node's own `updated` entries, so one subscription to
the node's id is enough to show what it did. The main agent's channel also says
where each run began and holds every run it ran, the runs its sub-agents' reports woke included: it
reads `run_started`, the run's events, `done`, and again for the next run. A sub-agent's channel is
its own run only: it begins with one `run_started` (`prompt`) whose `text` is the task it was
asked, and ends with the run's `done` and then its `closed`. One stored by an older release has no
`run_started`.
`run_started` says why the run started (`cause`: `prompt`, a user's prompt sent directly or started
from the queue, or `wake`, the run the conversation starts itself to deliver finished background
work) and the user message it answers (`messageId`; for a wake, the prompt's it goes on from). A
`prompt`'s entry also holds the prompt's `text` as the user wrote it: at most 20,000 characters, and
shorter when its JSON would not fit a stored entry, so it can be a shorter prefix than the tree's
`prompt_started` holds; a `wake` has none. The text is the user's and is untrusted like any text on
a channel. A conversation that keeps no channels writes none, and a wake with no message to name yet
(a reopened conversation's first run before any prompt) writes none. A `task_running` event names the node a tool started
(`nodeId`), so a client joins a tool call to the channel of the sub-agent or command it launched.

```bash
curl -N -X QUERY "$URL/conversations/$ID/subscribe" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"subscriptions":[{"channel":"<the main agent’s node id>","from":"tail:50"}]}'
# data: {"cursor":"s6","channel":…,"type":"item","item":{"kind":"message","id":…,"text":"Understood.","reason":"completed"},"messageId":…}
```

- **A reply is one item, or several.** A message item holds at most 8,192 UTF-16 code units of text
  (a longer reply is a run of items), and its text as it streams is only in the `live` frames.
- **Streamed text is merged in a channel of the earlier form.** The `text_delta` events a session
  sent within 50 ms of each other are one entry: the first delta's, with all their text and
  `lastSeq`, the `seq` of the last one in it, so a client that follows a session by `seq` knows
  what it has. A merged entry holds at most 8,192 characters of text. The server no longer writes
  this: it is what a channel stored by an older release, and not migrated, holds.
- **An event too large to store** (an entry is at most 64 KiB of JSON) is an `event_omitted` entry
  in its place: its type, its `seq` and its size, never its content. In a channel of the earlier
  form, a stub of an event of one tool call (`tool_call_started`, `tool_result`, `task_running`)
  also keeps `call`, the call's `id` and tool `name` (each at most 200 characters; an id that is
  empty, longer or not well formed leaves `call` out, since an id is never cut), so a client that
  reads only that channel can still end that call's step. The item form stores no such event (an
  item that is too large keeps its header, above), so its stubs name no call.
- **The conversation's own notices are not here**: a storage failure and an extension's own event
  are on the tree channel, and an approval, a queue change and a node's lifecycle too.
- **A run costs few entries**: a reply is one item, not an entry for each window of its text, and
  a tool call and its result are one entry. Reading it is bounded like any channel:
  a read that would send more than 8 MiB of stored history is refused as `400`, whether it asks
  from `start`, from a cursor or for a `tail` (a tail may be up to 1,000 entries of up to 64 KiB),
  so ask from a cursor near the end or for a smaller tail.
- **A channel that could not be written** (its quota, a disk that failed, an event JSON cannot
  carry) ends as `failed` at the last entry stored, and the run goes on.

## A command's output

A command's or a service's complete output is the channel of its node. Subscribe to the node's id
(the tree lists it, with the command) and read `output` entries between `opened` and `closed`:

```bash
curl -N -X QUERY "$URL/conversations/$ID/subscribe" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"subscriptions":[{"channel":"<a command node id>","from":"start"}]}'
# event: entry   data: {"type":"opened","cursor":"b0","node":{"kind":"command",…},…}
# event: entry   data: {"type":"output","offset":0,"text":"building\n","cursor":"b9",…}
# event: entry   data: {"type":"closed","state":"completed","exitCode":0,"cursor":"b9",
#                       "output":{"status":"complete"},…}
# event: end     data: {"type":"end","channel":"…","reason":"completed","cursor":"b9"}
```

- **An entry is text.** `text` is UTF-8 in a JSON string, at most 16 KiB of bytes, cut between
  characters, so no character is split across two entries and nothing needs decoding (no base64).
  `offset` is the byte offset of its first byte and `cursor` the offset after it, so the next entry
  starts where this one ended and a client that keeps the last cursor sends it back as `from` to
  get the bytes after it, never `opened` again. `at` is not when a byte was printed, which is not
  recorded: live, it is when the first bytes of the entry were stored, and for the history of a
  command that has ended, when it ended.
- **Positions.** `start` is all of it, `tail:<n>` the last `n` bytes, `now` only what comes (with a
  `head` frame at the size it stands), and `b<n>` the bytes from `n`; `n` past the end is
  `422 cursor_out_of_range`. A read of more than one request may hold (8 MiB of JSON, with its
  other channels) is refused as `400`: for `start`, and for a cursor more than about 8 MiB behind
  the end. It is refused before anything is read when even the cheapest text (three bytes to a
  character of JSON) would not fit, and otherwise after reading up to the budget, which is given
  back. Output history is not paged, so a log larger than that cannot
  be read in full through this route yet: ask from a cursor nearer the end, or a tail, which
  skips what is before it.
- **It streams.** What the command prints is sent as it is stored, batched for at most 100 ms (a
  command that prints a character at a time is not a frame for each). A client that does not keep
  up is cut off (`end` with `cut_off`, after which no frame of the channel follows) and resumes
  from the `cursor` the frame carries, which reads the rest from the store with no byte missed or
  repeated, as long as what is left fits one request (see above). Every subscriber does its own
  encoding of what a command prints: 64 subscriptions to one command that prints fast are about 64
  times the work of one.
- **How it ended.** `closed` comes after all of the output, at its end, with the exit code and
  `output: { status }`: `complete`, or `incomplete` with a `reason` when something was lost (the
  log reached its size limit, a write failed): what was served is then a prefix, never presented
  as all of it. A command the server stopped under is `closed` as `lost`, at the end of what it
  printed. A command whose output was not stored has no `output` entries.

**Command output may contain secrets.** A command prints whatever it prints (an environment, a
credentials file, a token in a URL), and this serves all of it, not the bounded preview the
tree carries. The server does not look for secrets and does not redact. For now
any holder of the token reads it for a command in any conversation the server keeps, whichever
profile it runs on (profiles are not a boundary between token holders). Show it as untrusted
terminal text: it holds whatever escape sequence the command wrote, so a front end escapes it (the
terminal's `plainTerminalText`) and never passes it to a screen as it is.

## Commands to a node

A command is addressed by the node in the path, which a client gets from the tree, from the
`node` of a prompt's answer (the main agent) and from a channel it follows. What a command did
arrives on the node's channel and the tree.

```bash
curl -X POST "$URL/conversations/$ID/nodes/$NODE/cancel" -H "Authorization: Bearer $TOKEN"
curl -X POST "$URL/conversations/$ID/nodes/$NODE/messages" -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' -d '{"text":"look at the tests first"}'
```

- **Cancel** answers `200` with `{ "ended": boolean }`. A command or a service is killed and a
  sub-agent stopped, as the agents' `control` (action `cancel`) does, and the request waits until the process has
  exited, **for at most 10 seconds**. `ended: true` says it had exited. `ended: false` says the
  kill was sent and the process had not exited in time, so it may still run: a process that cannot
  be killed (one that left its process group and holds its output open) never ends its task; the
  node's channel and the tree say when it ends. The main agent is only signalled, as `POST /stop`
  does (its prompt ends soon after, with its history valid), so its answer is always `ended: false`,
  and with no prompt running that does nothing. A kind nothing can cancel (an extension's) is
  `400 bad_request`. The agent that started a command or a sub-agent the user cancelled **is told**:
  it gets the ordinary notice of a finished task with the status `cancelled`, for its next turn
  (see the wire model's "Commands"); its own `control` cancel is not reported.
- **A message** is `{ text }` (one to 20,000 characters), answered `204`. It reaches the **main
  agent** as the user's, at its next model call, or at its next prompt when it is idle. An inbox
  holds up to 100 messages and 400,000 characters together until the agent takes them: past that a
  message is `409 cannot_queue`. A retry helps once the agent has taken them, which a running agent
  does at its next model call and an idle one only at its next prompt, so a client that fills an
  idle agent's inbox stays refused until the user sends one. A sub-agent is `400 bad_request`: it
  is messaged only by the agent that started it, so the user cannot steer one through the API yet.
  A command, a service and an extension's node are no agent (`400`).
- **A node that has ended** is `409 node_ended`, including one a conversation has already released
  (it does so soon after a finished command's end is reported). **After a restart and a reopen,
  the main agent and the sub-agents that were open go on under the node ids they had** (idle, a
  cut-off run `interrupted`), and a message to one is taken as before. The nodes the reopen could
  not go on with are history: the tree still lists them (a command or service as `lost`, an ended
  command as it ended), and a command to one is `409 node_ended`: node ids are numbered by a
  counter that only goes up, so an id issued earlier that no live node has is ended. A node the conversation never had is `404 not_found`: one never issued (numbered
  past the counter), one of another conversation, and an id that is not a node id's shape, all
  with one message, so a request learns nothing about a node it cannot reach. Whether it exists is decided before
  whether it has ended. A refusal's message names the node the client sent, never an internal id.
- **Who may send them**: any token holder, to any node of any conversation the server keeps, as it
  may read their output (see the Security notes): there is no scope yet.

## The tree

`GET /conversations/:id/tree` answers what a sidebar, a conversations list or a notification needs
without subscribing to every node: the tree as it stands (`TreeSnapshot`), with the `cursor` of the
tree channel's last entry it covers.

```bash
curl "$URL/conversations/$ID/tree" -H "Authorization: Bearer $TOKEN"
# { "channel": "tree", "type": "snapshot", "cursor": "s7", "at": …,
#   "nodes": [ { "kind": "agent", "id": …, "state": "idle", … }, { "kind": "service", … } ],
#   "approvals": [ { "node": …, "request": { "id": …, "command": "git push", … } } ] }
```

It holds every node, with its owner (`parent`), kind, state and times, ended ones included, and each
approval still waiting with the node that asked, so a client that connects late sees a service that
runs on and an approval that waits. A client starts from it and follows from its cursor, with
`from: <cursor>` or in one request with `from: snapshot`, and ends with what one that replayed the
whole channel from the start has: both are the same fold of the same entries. It is a view, not an
entry of the channel.

The tree channel holds, besides the nodes' lifecycle (`node_opened`, `node_updated`, `node_closed`)
and the approvals asked for and answered or given up, the conversation's own notices: its queue, a
queued line starting (`prompt_started`) or refused (`prompt_refused`), each with the message id it
was accepted with, the ids a client's edit dropped (`dropped` on `queue_changed`), a storage
failure, and, once per reopen that found work the server left unfinished, `server_restarted`: the
nodes closed as `lost` by id and kind (at most 20, with `lostNodeCount` the true total) and
`approvalsGivenUp`, written after those closes (an agent the reopen goes on with is not lost and
not counted). A reopen that found nothing unfinished writes none, and a snapshot does not hold it:
a client reads it from the tree channel's `start`. A client skips an entry type it does not know;
one built before that rule cannot read a tree replay that holds `server_restarted` (its subscribe
stream fails at the entry; a client that attached with a snapshot after the entry was written, or
is connected live, is not affected), and a release without the entry cannot go on from a stored tree
that holds one (it tells `storage_failed` once and does not extend the tree). The fields of an entry with no bound of their own near what a store keeps are cut so the
entry is 16 KiB of JSON or less: an approval's command, concerns, tool name and call id (the call id
to 200 characters), a command's command, output, description, reason and error, and the message of
an answer. An approval's command is the
whole command when it fits, so a read-only subscriber sees what would run; one that does not is cut,
its first concern says so, and the request then offers only to skip it (no run, no grant), so a
client that follows the options the tree gives is never offered to approve a text it was not shown
whole. (The approval itself is answered by its id, as ever, and the server accepts any answer the
request it holds allows: the tree is a view, not a gate.) The full command is in the approval's own
request. An output keeps its end, a message ends in `…`. A snapshot at its bounds (1,000 nodes, and as
many approvals waiting; the oldest ended node nothing hangs from is dropped past that) is about 32
million characters of JSON: about 32 MiB of ASCII, up to three times that in bytes for text of
wide characters, and a held `GET /tree` response costs the server several times its size in memory
while it is sent (about 140 MiB for the widest). The tree channel has the same 4 GiB quota as any
channel, counted in bytes, and shares the conversation's 32 GiB with the node channels, so a client
that changes the queue some hundred thousand times with long lines fills it: the tree then stops being
written and is answered `507`, as below, for as long as the conversation lives. A snapshot taken (`from: snapshot`) is held in memory
by the server and counts against what the conversation's subscriptions may hold (128 MiB), not
against the 8 MiB of stored history a request may read. `GET /tree` is built and sent whole and is
not counted against that pool, like `GET /messages`: a token holder that asks for it many times at
once costs the server that much memory each.

It is `404` for a conversation that is not live (or closed) or whose host keeps nothing, and `507`
when the tree channel could not be stored (a stored channel that a reopen could not go on from, or a
write that failed at any point): a tree that stopped being written would stand still while the
conversation went on, so it is refused rather than served as if it were current.

A request is refused before the stream opens, with the status of any other route's failure (below):
a position the channel cannot be asked for, or a cursor it does not hold, or a conversation that
already serves 64 subscriptions. It reads at most 8 MiB of stored history for the whole request and
refuses a request for more, never cutting it: subscribe from a cursor or a tail. What a
conversation's subscriptions hold for clients that have not read it is bounded too, 128 MiB of JSON
(the heap is up to about twice that) all together, counted from the moment the history is being
read; what a paused read is told meanwhile is not counted, only bounded to 1,000 events a channel.
History that does not fit is refused as `too_many_subscriptions`, and a channel with more
than 1,000 live frames waiting, or whose next frame does not fit, is cut off on that channel only. A
client leaving frees its place at once, also while its history is still being read, which stops. A
quiet stream gets a `: heartbeat` comment every 15 seconds and `X-Accel-Buffering: no`, so a proxy
in between neither closes nor buffers it.

### Earlier history

A client that read only the end of a long history (a tail, since the whole of it is over the 8 MiB
above) reads the rest a page at a time with `QUERY /conversations/{id}/history`, body
`{ "channel": "<a node's id, or tree>", "before": "s120", "limit": 200 }`. It answers
`{ "entries": [...] }`: the `limit` entries just before the entry with cursor `before`, oldest
first (fewer when the channel begins sooner, none when `before` is its first entry); the next
page is asked before the first cursor of this one. `limit` is at most 1,000, as a tail is. It is
stored history and nothing more: it follows nothing, and an entry stored after it is not in it.
While it reads it is one of the conversation's 64 connections and what it holds counts against
the 128 MiB its subscriptions share, so pages asked at once cannot hold more together than they
may; a page that does not fit is `429` (`too_many_subscriptions`): ask again.

Only a channel that numbers its entries has places to count back from: an agent's and the
conversation's own (the tree, usage and views). It is `400` (`bad_request`) for a command's or a
service's output (counted in bytes, which a tail and a cursor serve), for a `before` that is a byte
cursor and for a page over the 8 MiB a request may read, which is refused, never cut: ask again for fewer entries
(the client does, with a quarter as many each time). `422` (`cursor_out_of_range`) is a `before` no
entry of the channel has, and `404` a channel the conversation does not have, with one message for
all of them, as for a subscription. The conversation must be live (`reopen` a stored one first),
and an entry the contract does not know is `507` (`storage_failed`).

## Usage

`GET /conversations/:id/usage` answers what the conversation's model calls have used, per node and
in total (`UsageSnapshot`), with the `cursor` of the usage channel's last entry it covers. The
backend counts it, once, from the loop's `usage` events; a client asks, or follows the channel, and
counts nothing.

```bash
curl "$URL/conversations/$ID/usage" -H "Authorization: Bearer $TOKEN"
# { "channel": "usage", "type": "snapshot", "cursor": "s5", "at": …,
#   "total": { "calls": 6, "inputTokens": 41200, "outputTokens": 3100, "cacheReadTokens": 30800,
#              "cacheWriteTokens": 2400, "estimatedCostUsd": 0.31, "missingUsageCalls": 0,
#              "unpricedCalls": 0, "incomplete": false },
#   "nodes": [ { "node": …, "calls": 4, …, "context": { "used": 9800, "cached": 7200, "window": 200000 } },
#              { "node": …, "calls": 2, … } ] }
```

- **What it counts.** Each node's calls, its input, output, cache read and cache write tokens, its
  estimated cost, and the total of every node. The cost is the sum of what each call's usage event
  carries, which is the rate its model is configured with (`pricing`, USD per million tokens),
  captured when the call is made, so switching models never reprices an earlier call. It is an
  estimate from that rate, not a figure a provider billed. A call that reported tokens but had no
  price is in `unpricedCalls`, adding nothing to the cost; one that reported no tokens is in
  `missingUsageCalls`, never counted as zero usage. A provider's numbers are its own: tokens that
  are negative, not whole or more cached than sent count as tokens it did not report, a cost that
  is not a finite amount as no price. `incomplete` says the figures are a lower bound: a turn ended
  with no usage reported, or the conversation was kept before the usage channel existed.
- **How full the context is.** An agent's record has `context`: what its last call used, how much of
  that the prompt cache served and the window of the model it ran against. A call that wrote a
  summary is counted in the figures and is not the context.
- **Following it.** The usage channel is a channel of the conversation itself, like the tree: a client
  starts from the snapshot and follows after its cursor with `from: <cursor>`, or in one request
  with `QUERY /subscribe` and `from: snapshot` on the channel `usage`. An entry (`node_usage`) carries
  a node's figures and the total as they now are, not what was added, so a client replaces what it
  holds, an entry told twice does no harm, and the usage a snapshot and the entries after it give is
  the one the whole channel gives. A client never has to dedupe.
- **Across a restart.** The usage is stored (`channels/usage.jsonl` in the conversation's folder).
  A reopened conversation goes on from it: its first life's nodes keep their records, under the ids
  they were made under, and the total still covers them. A conversation kept before the channel
  existed opens it at its first reopen with its total `incomplete`: what it used before is not
  counted, and says so rather than read as zero. Calls made while a write was failing, or just
  before a crash, are not on the channel either.
- **Bounds.** A snapshot holds at most 1,000 nodes; past that the records of the oldest nodes that are
  not open are dropped (an entry that drops some says so, `evicted`), and their calls stay in the
  total. The usage channel has the same quotas as any channel and shares the conversation's 32 GiB;
  an entry is a few hundred bytes, one for each model call.

It is `404` for a conversation that is not live (or closed) or whose host keeps nothing, and `507`
when the usage channel could not be stored (a stored channel that a reopen could not go on from, or a
write that failed): usage that stopped being written would stand still while the conversation went
on, so it is refused rather than served as if it were current. A subscription to it is refused as
any other is (below).

## Views

The views an extension or the harness puts in a conversation (see the
[wire model](../../../packages/protocol/docs/wire-model.md#the-views-channel)) are read from the
`views` channel only: there is no `GET` for them. A client asks for it like any channel of the
conversation:

```bash
curl -N -X QUERY "$URL/conversations/$ID/subscribe" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"subscriptions":[{"channel":"views","from":"snapshot"}]}'
# event: snapshot  { "type": "snapshot", "channel": "views", "cursor": "s3", "views": [ … ] }
# event: entry     { "type": "view_put", "channel": "views", "cursor": "s4", … }
```

- **From the snapshot.** `from: snapshot` first sends the views as they stand, each once, with the
  `cursor` of the entry the snapshot covers up to; a conversation with none sends `views: []`. The
  entries after that cursor follow as `entry` frames: `view_put` (a view as a whole), `view_patch`
  (changes to one) and `view_removed`. A patch is written when its coalescing window ends, and a
  snapshot writes what is owed first, so the snapshot never lags the entries.
- **The cursor.** The entries are numbered, `s<n>`, and a client that lost its connection asks
  again with `from: <the last cursor it heard>` and is sent what follows it, none missed and none
  sent twice. A cursor past the end of the channel is `422` (`cursor_out_of_range`): ask again from
  `snapshot`, which replaces what the client holds. A client of the views asks from `snapshot` or
  a sequence cursor, the two forms this section describes. A byte offset (`b<n>`) is not a valid
  request for this channel, as is a `tail` over 1,000 entries. Other forms the request accepts
  (`start`, `now`, `tail:<n>`) are not described here.
- **Across a restart.** The channel is stored (`channels/views.jsonl`). A reopened conversation
  serves the views from its files, and goes on with the numbering after them. The channel ends
  `failed` for a client when its conversation closes: ask again once it is reopened.
- **Who may read it.** The route needs the token like every route, and a conversation that is not
  live (or closed), or whose host keeps nothing, is `404` (`not_found`), as for every channel.

`watchViews` in `@sheavly/client` does all of this: it starts from the snapshot, resumes after a
dropped connection, asks again from the snapshot when it must, and keeps `views()` as the
registry stands.

## Live frames

An extension that has a picture that changes (`context.live`, declared under `ui.streams` in its
manifest) streams it to the UIs that follow its conversation. The frames are presentation, not
record: they are **never written** to the conversation's files, channels or history, never
replayed and never returned by any other route. A UI that was away sees no frame it missed, and
what a replay shows is the poster a view keeps. This is the one documented exception to "replay
shows what the user saw" ([the UI framework](../../../docs/ui-framework.md), the live frames).

```bash
curl -N -X QUERY "$URL/conversations/$ID/live" \
  -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"streams":["browser.page"]}' --output frames.bin
```

- **The request.** `{ streams }`: one to four distinct names, each `<extension>.<name>`
  (`bad_request` otherwise, before any stream opens). A name no extension has open yields nothing,
  and one nobody declares stays as silent: the request is accepted either way, so it tells a client
  nothing about which streams exist. An unknown conversation is `not_found`, one that already serves
  16 live followers `too_many_subscriptions` (429). It needs the token and the `Host` and `Origin`
  checks like every private route.
- **The answer.** `application/octet-stream`, never server-sent events, until the client leaves or
  the conversation closes. Each frame is `[u32 header length][header JSON][u32 payload length][payload]`,
  both lengths **big-endian** and bounded (the header 1,024 bytes, the payload 2 MiB, neither zero), the
  header `{ stream, seq, mediaType, width, height, at }` with `mediaType` one of `image/jpeg`,
  `image/png` and `image/webp`. `seq` counts the frames a stream passed, so a gap says frames were
  dropped. The answer carries `nosniff`, `private, no-store`, the download's `sandbox` policy and
  `Cross-Origin-Resource-Policy: same-origin`: it is a stranger's bytes and is never to be rendered
  from the API's origin. `@sheavly/client`'s `followFrames` reads it with every length bounded.
- **Backpressure.** Per follower the host holds at most the newest unread frame of each stream,
  and the response takes a frame only when the connection has drained the last: a reader that
  stalls sees the newest frame when it resumes and never a backlog, and costs the server one frame
  of each stream it follows. A follower that leaves (a closed connection, an aborted request) hands
  its slot back at once, also when the socket is destroyed with no abort (the body's `cancel`). A
  frame that cannot be written (the host judges size and type first, so this is a defect) is skipped
  and logged as `live.frame_skipped`, never an error of the body: no other follower is ended.
- **A silent client keeps its slot.** The wire has no heartbeat, and neither the backend nor the
  gateway sets an idle bound for this route: a client that connects and dies without a trace, or
  just holds its socket, keeps one of the conversation's 16 follower slots until the transport
  notices (about the operating system's TCP timeout, an estimate, not measured). Sixteen such
  connections make the real UI get `too_many_subscriptions`: a token holder can lock the UI out of
  live frames. The cap protects memory (16 followers x 4 streams x 2 MiB at most), not access. A dead
  client noticed within a bounded time is issue #825; no keepalive or idle timer is added here.
- **The body.** The request's JSON body is held to the generic 5,000,000 bytes of every JSON route
  (a larger one is `413`), not to a few KiB: the route table has no per-route limit for a JSON body,
  so a smaller one is left for a later change, and the schema then refuses anything but one to four
  names.
- **What the host checks of a frame before it goes out.** The extension's host refuses a frame whose
  bytes are not the declared type (PNG signature, JPEG `FF D8 FF`, `RIFF....WEBP`), over 2 MiB, or
  with sizes that are not whole pixels up to 16,384, and passes at most 30 frames per second of each
  stream, dropping and counting the excess; at most four streams are open in a conversation.

## Several UIs on one conversation

An editor and an agent window can be views of one conversation. One starts it; the other finds it
with `GET /conversations` (each entry has its `id`, `title`, main `session`, whether it is
`running`, and `startedAt`) and opens its own `QUERY /subscribe` on the tree and the main agent's channel, from `start` to catch up. Each
then sees every prompt either sends, live and in the same order. Either can send the next prompt:
one sent while another runs waits in the queue, which both see. Either can answer an approval: the
first answer counts, and a later one gets `unknown_approval`.

There is no way to send text to a running prompt: it waits in the queue, and the conversation asks
what runs to yield so the line starts once the model finishes its turn rather than after background
work. `POST /conversations/:id/yield` (no body) asks the same by itself: the running prompt ends as
`completed` at its completion point, background work keeps running and its results reach the next
prompt. A run held on `await_tasks` ignores the yield while its grouped tasks run, and is still
accepted; once they settle the run ends at its next completion point. It returns JSON
`{ accepted: true }`, or `{ accepted: false }` when the conversation is idle or its run is
stopping. Unknown ids return `404 not_found`.

## Approvals

An approval a tool asks for is an entry on the tree channel, which shows each waiting approval
with the node that asked. A client answers with `POST /approvals/:approval`. A client that will
answer says so when it opens the tree channel's subscription (`QUERY /subscribe` with
`approvals: true`); while at least one such connection is open, a request waits for an answer. A
conversation that has had such a connection accepted (a subscription that opened; a refused claim
does not count), for as long as the server keeps it live,
keeps a request waiting with none open: the call that asked does not go on and nothing answers
for the user, with no timeout, until a client answers, the call is interrupted or its session
ends. The waiting approval is in the tree channel's `snapshot` (and its log), so a client that
claims `approvals` again reads it and answers it; the first answer wins and a second gets
`unknown_approval`. A conversation that never had one refuses a request at once, as in a headless
run: a script that only sends prompts, or a UI that never answers, never leaves a run waiting on
an approval no one will give. After a server restart a conversation counts as having had no
approver until a client claims again, and every approval left waiting is given up.

## Extension actions

`POST /conversations/:id/extensions/:extension/:action` is the one route a UI uses to act on what
an extension shows (press a button, submit a form, ask for more). The typed route table stays
closed: this is its single open member, in `openapi.json` as one path whatever the extensions
serve. Its body and answer are any JSON value (`JsonValue`) in the contract, because each
extension declares the schemas of its own actions.

- **Scoped to a conversation.** An extension lives once per conversation (each conversation's
  harness activates its extensions again, with their own state and run services), so the action
  runs against the conversation's own instance, and the path carries the conversation id. There
  is no `/extensions/:extension/:action` without one; it is a `404`.
- **Declared, not discovered.** The extension lists the action in its `sheavly.json`
  (`serves.actions`, kebab names) and returns it from `activate` as `actions` (`defineAction`: the
  zod schemas of the request and of the response, and the handler). The host refuses an action
  that is not declared and one declared that is not returned, so the run does not start with
  either (`@sheavly/extension`, [contributions](../../../packages/extension/docs/contributions.md#actions)).
- **Both sides are validated.** The body is parsed with the action's request schema (a refusal is
  `400 bad_request` with the schema's issues by path, as a built-in route's is, and the handler
  never runs); the handler gets the parsed value. What it answers is parsed with the response
  schema and must be JSON (no `undefined`, `Date`, function, `NaN`) of at most 5,000,000 bytes:
  anything else is `500 internal` with the fixed message. The schema's output is what is sent, so
  a field it strips never leaves.
- **Names.** `:extension` and `:action` must be a lowercase kebab name (letters, digits and
  hyphens, at most 128 characters). A name that is not one is looked up nowhere and answered
  `404 not_found` without repeating it: it is not normalised, so `..`, an encoded slash (`%2F`) or
  an upper-case letter never reach another route or another action. An extension that is not
  active (never loaded, or skipped because a service it requires is missing) and an action it does
  not serve are `404 not_found` with a message that names them.
- **Same gates as every private route.** The bearer token (`401` without it), the `Host` and
  `Origin` checks, and the 5 MB JSON body limit (`413`, counted while the body streams).
- **Aborted and bounded.** The handler gets an `AbortSignal` that aborts when the client goes away
  or after 30 s (`ACTION_TIMEOUT_MS`); the call stops waiting then even if the handler ignores it,
  answering `500 internal` for the time-out. A handler that ignores the signal keeps running in
  the background: honour it.
- **Failures never leak.** A handler that throws or rejects, an answer off its schema and a
  time-out are `500 internal` with the message every server failure has; the cause (with its
  stack, redacted like the others) is in the conversation's log under `api.request_failed`, with
  the route pattern and never the URL or body.
- **Least privilege, not a sandbox.** The handler is a closure of the extension's `activate`, so
  it reaches only what the extension reads through its declared run services and grants; it is
  Node code like the rest of the extension (see [extensions](../../../.agents/skills/sheavly/extensions.md)).

`@sheavly/client` calls it as `client.extension({ id, name }).call(action, body)`.

## Errors

Every failure is `{ error: { code, message } }` (`ServerError`):

| Status | Code                     | When                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ------ | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 400    | `bad_request`            | a body that doesn't parse, or an approval answer its request didn't offer; a handshake body over 1 KB, or a nonce that is missing, shorter than 22 or longer than 86 characters, or not unpadded base64url (the message never repeats the nonce); a `QUERY /subscribe` for a position its channel cannot be asked for (a tail over 1,000 entries on an agent's channel or 65,536 bytes on a command's, a cursor of the other kind) or for more than 8 MiB of stored history, or a claim to answer approvals (`approvals: true`) without a tree subscription; a command to a node its kind cannot take (cancel an extension's node, message a command, a service or a sub-agent), or a message with no text or over 20,000 characters; a title that is not one line of plain text, is blank, holds a character that draws nothing or is over 80 characters (the message never repeats the title) |
| 401    | `unauthorized`           | no token, or a wrong one, on any route but `GET /health` and `QUERY /handshake`; also an unknown path, an `OPTIONS` request and another method on those two paths                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 403    | `forbidden`              | a request whose `Host` is not one of the server's names, or that carries an `Origin` the server does not list, on any route, before the token is looked at; also a setup that hands out access on a server that listens beyond this machine                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 404    | `not_found`              | no such conversation (or route), or one already closed; for `QUERY /subscribe`, a channel the conversation does not have, whatever the reason; for `GET /tree` and `GET /usage`, a conversation whose host keeps no tree or no usage; for a command to a node, one the conversation never had, one of another conversation, or an id that is not a node's                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 404    | `not_found` (file)       | `GET /attachments/:attachment` or a prompt or queue that names a reference the conversation does not hold: never stored, deleted, malformed or another conversation's, all one answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 404    | `not_found` (action)     | `POST /conversations/:id/extensions/:extension/:action` for an extension that is not active in the conversation (one it never had, one the run skipped), an action it does not serve, or a name that is not a lowercase kebab name: the message names a valid name and never repeats an invalid one ([extension actions](#extension-actions))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 400    | `bad_request` (action)   | a body the action's own request schema refuses: the message lists the schema's issues by path (`title: Invalid input: expected string`), as for a built-in route, and the handler never ran                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 500    | `internal` (action)      | an action that threw, ran past its 30 s, or answered off its response schema or with something that is not JSON, never the detail: the message is the fixed one and the cause is in the conversation's log                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 404    | `unknown_approval`       | no approval waiting with that id                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 408    | `request_timeout`        | an upload whose body sent no byte for 10 s, or that did not finish within 120 s (about 2.2 Mbit/s for 32 MiB): nothing was kept                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 409    | `session_running`        | a prompt is still being prepared or running in that conversation, for a client that sends with `send` in-process                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 409    | `cannot_queue`           | the conversation is busy and this prompt cannot wait: it picks skills as `parts`, it is over 20,000 characters, or 100 lines already wait; for a message to an agent, its inbox already holds 100 messages or 400,000 characters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 409    | `node_ended`             | a command to a node of the conversation that has ended (a released one too): nothing can be sent to it any more, which is not `not_found`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 409    | `conversation_live`      | `DELETE /stored-conversations/:id` for a conversation that is live or being reopened: it can still write, so close it first (`DELETE /conversations/:id`) and ask again; `PUT /stored-conversations/:id/title` for one that is live, being reopened or being closed: rename it with `PUT /conversations/:id/title`; `POST /stored-conversations/:id/migrate` for one that is live or being reopened                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 413    | `payload_too_large`      | a JSON body over 5 MB, or an upload over 32 MiB (by its `Content-Length`, or counted as it streams): the request is too large, send less or upload the file                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 415    | `unsupported_type`       | an upload, or an inline file of a prompt, whose media type no attachment type of the conversation takes, or an upload with no usable `Content-Type`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 422    | `unknown_skill`          | `parts` picked a skill no one has                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 422    | `invalid_attachment`     | a file whose bytes are not the type it declares, an empty upload, or a prompt with more than 20 files or more data than a message may hold; the message says which                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 422    | `unknown_model`          | `PUT /model` named an id the conversation hasn't                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 422    | `cursor_out_of_range`    | `QUERY /subscribe` named a cursor the channel does not hold (or one past the end of a command's output); it is never clamped to the nearest, so ask again from `start` or a tail                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 429    | `too_many_subscriptions` | the conversation already serves 64 subscriptions, or its subscriptions hold too much for the history asked for to fit; ask again when one has ended                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 503    | `busy`                   | the conversation already holds 8 uploads, or the host 64: nothing was read, ask again shortly                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 507    | `quota_exceeded`         | the conversation holds as many files or bytes (5,000 files, 1 GiB) as it may, so this file is not kept; the request is fine and nothing smaller helps until files go. Never a failing disk                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 507    | `storage_failed`         | an attachment could not be stored or read (a fixed message; the cause is in the log); the conversation could not be stored, so it takes no more prompts rather than carry on unrecorded; for `GET /tree` and `GET /usage`, its tree or usage channel could not be stored; for `QUERY /subscribe`, a command's output could not be read                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 500    | `internal`               | the server failed; the message never holds its details                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

A prompt that can't start is answered with an error before its stream opens.

## Security

- `serve.ts` binds to `127.0.0.1` by default: the backend runs commands for whoever reaches it.
- The token is compared in constant time, sent only in a header (the subscription is `QUERY` read with
  `fetch`, never `EventSource`, so it is never in a URL), and never logged.
- **The `Host` and `Origin` of a request are checked first**, before the public routes and before
  the token, so a web page whose name was made to resolve to this machine (DNS rebinding) cannot
  reach any route. The `Host` names a request may carry are `localhost`, `127.0.0.1` and `[::1]`
  always, the name the server is bound to unless that is a wildcard address, and those in
  `SERVER_ALLOWED_HOSTS` (comma-separated host names, for a server reached by its name; `0.0.0.0`
  is never one, since a page can reach a server through it). Only the name is compared, never the
  port: a port forwarded over SSH carries the port it forwards, not the server's. A request with
  any `Origin` is refused unless `SERVER_ALLOWED_ORIGINS` lists it (comma-separated origins such as
  `https://app.example`; none by default, and `Origin: null` never): the terminal, the editor
  extension and `curl` send none. Listing an origin only lifts that refusal: the server sends no
  CORS headers, so a listed page still cannot read an answer or send the token (a preflight is
  answered `401`), and the list is a step toward a browser front end, not one. A cross-site `GET`
  that carries no `Origin` (an image, a navigation) reaches only `GET /health` with a loopback
  `Host`, and cannot read the answer. The refusal is `403 forbidden` with a fixed message that repeats
  nothing the request sent. A `Host` that is not a name at all (a user name, a path) is refused too
  (the server's own request builder answers some of those `400` before the check is reached).
  `request-origin.utils.ts` holds the rules, and `host-origin-check.test.ts` sends a foreign `Host`
  and an `Origin` to a listening server over every route of `API_ROUTES`, so a route added later
  is covered, and a public one cannot be left outside the check.
- **Two routes answer without the token**, `GET /health` and `QUERY /handshake`, so a client can
  check what it found before it trusts it with the token. They reveal only that Sheavly runs on
  that address and its two versions (the backend's and the protocol's); health has exactly the keys
  `status`, `serverVersion` and `protocolVersion`, and no path, process id, home folder or
  conversation data. Their handlers receive no conversations, setup, workspaces or permissions.
  The handshake returns an HMAC of the client's nonce, the server's per-start instance id and the
  protocol version, keyed with the token: the token and the instance id are never in an answer.
  They are registered ahead of the token check and read at most 1 KB of body (every private route
  has its own limit, after the token check: 5 MB of JSON, or 32 MiB for an upload). There is no rate limit on them, they keep no state and nothing about
  them is logged, not the nonce nor the proof. A route is private unless the contract marks it
  `public`, and a test (`public-routes.test.ts`) pins the public set to these two.
- **Files are a stranger's bytes served from the API's own origin.** A download is therefore never
  rendered and never trusted ([files](#files)): `Content-Disposition: attachment` makes a browser
  save it, `X-Content-Type-Options: nosniff` stops it guessing a type, `Content-Security-Policy:
sandbox; default-src 'none'` makes it inert if it is opened anyway, `Cache-Control: private,
no-store` keeps it out of caches, and its `Content-Type` is the one stored for it, which the
  attachment type checked against the bytes at upload: never one from the request, and never a
  guess. The name in `Content-Disposition` is the stored one with quotes and line breaks replaced
  and the rest percent-encoded, so a name cannot end the header or start another. An unknown
  reference and another conversation's are one `404`, so the route is no oracle for what exists.
  Every upload and download needs the token and the conversation's id like any route, and the host
  checks the conversation: a reference is only ever read from the store of the conversation named
  in the path.
- **Slow requests are cut off.** The two public routes read a body without a token, so a client
  that trickles one is unauthenticated work. `serve.ts` sets the server's `requestTimeout` to 30 s
  (the whole request, head and body; Node's default is 300 s) and `headersTimeout` to 10 s (the
  default is 60 s), and checks for expired connections every second (`configureServerTimeouts`).
  They bound the receiving of a request only, so a server-sent event stream, which is a response,
  stays open as long as it needs. The 30 second request timeout covers the whole request body,
  so a legitimate large prompt sent over a very slow link (about 2 MB at 70 KB/s or slower) is cut
  off with a 408 too: the limit protects against a stalled caller, and that is the trade-off. The
  upload route alone has 125 s (Node has one timeout for the server, set to that, and the others
  are held to 30 s by a timer that ends them with the same `408`); its body is further bounded by
  an idle time and a deadline that answer `request_timeout` ([files](#files)).
  There is still no rate limit and no limit on the number of
  connections: a client that opens many connections, or many fast requests, is not stopped (only a
  conversation's subscriptions are counted: 64 at once).
- **A command's complete output is served to any token holder** (`QUERY /subscribe` on a command's
  node, see [a command's output](#a-commands-output)), and it may hold secrets: the server does not
  redact, and the token is not scoped to a profile or a conversation. That is why the `Host` and
  `Origin` check comes first and the token is never in a URL. A client shows it as untrusted
  terminal text.
- **An agent's channel serves everything the agent did, to any token holder** (`QUERY /subscribe`
  on a node's id, see [an agent's run](#an-agents-run)): the model's text and its reasoning
  state, each tool call's input and result (file contents, command lines, a command's bounded
  output preview) and its sub-agents' runs. The server does not redact it beyond what the loop
  already redacts of an error, and the token is not scoped to a profile or a conversation. A
  client shows it as untrusted text.
- `internal` errors never carry their message: it can hold paths or a provider's reply. The
  backend logs each one once as `api.request_failed` (the route's pattern and status, and the
  error with its stack and cause chain, redacted by `@sheavly/logger`): to the conversation's
  `log.jsonl` when the route has a conversation id, else to `~/.sheavly/logs/backend.jsonl`, and
  as a JSON line to stderr. A prompt the conversation runs itself, one a send started
  or one from its queue, that fails with nobody awaiting it (`prompt.failed`), and a run it starts
  itself for finished work (`conversation.wake_run_failed`), are logged the same way. The failures
  a kept conversation's runs record (a failed run, a failed hook, a tool that ended in an error:
  `run.failed`, `hook.failed`, `tool.failed`, one line each, with the session, the message, the
  model and the time of the event) are written to that `log.jsonl` only, as the run feed hears
  them; a write that fails never fails the run and is told once per conversation as
  `conversation.failure_log_failed` (code `write_failed`). What a
  reopen found wrong with a stored conversation (a migration that failed on storage, sessions that
  could not be put back) is a warning in that conversation's log,
  `conversation.stored_channels_problem`, with the kind (`code`; a failed migration is
  `migration_failed`) and a store's reason or `unexpected` (`reason`): never a message, a path or
  anything stored. A reopen restored from the channels that could not put back
  every sub-agent (one stored before the session id) or read every session's channel logs it once
  with code `restore_gaps` and `reason` as `lost_sessions:N,facts_unknown:M`: counts only; a
  conversation with no usable tree (channels with no tree and no stream, or a tree channel that
  cannot be gone on from) opens with no sessions and says `no_usable_tree:1` beside them, and its
  history is intact. A
  reopen that could not read the stored history of a sub-agent that completed owing its report logs
  the event with code `agent_report_lost` (the history proved damaged: the notice written says the
  report is lost) or `agent_report_owed` (the read failed and proved nothing: no notice is written
  and the next reopen tries again), each with the sub-agent's `sessionId` and nothing it held. A
  sub-agent the reopen would go on with whose stored history cannot be read is logged as
  `agent_history_unreadable` (its `sessionId` only): it is not gone on with and ends as before;
  so is one whose stored history is over the reopen's bounds (entries or bytes, one by one and all
  the histories together; the ones not read once the total is passed are logged the same way), and
  at most 250 sub-agents (the scope bound), parents first, are gone on with at all. The report a
  completed sub-agent owes is read through the same bounds and for at most 100 sub-agents per
  reopen; one over a bound or past that number is logged as `agent_report_owed`. One whose stored node
  channel cannot be gone on from (it ends in `closed`, holds nothing, is of an unknown form, counts
  bytes, could not be moved to the item form or cannot be read) is logged as
  `agent_channel_unreadable` (its `sessionId` only): it, and every session under it, is not gone on
  with, and its channel and tree node close as `lost`. The main agent is no exception: one whose
  channel cannot be gone on from is logged the same way (its `sessionId` is the main session's),
  comes back under a new node with a new channel, and the sub-agents under it end as before. A
  conversation stored before the channel layout is given its channels by the format chain at its
  first access (`conversation.format_upgraded`, with the versions and the time taken), not by the
  reopen; one the chain cannot take is refused (`conversation.format_refused`, reason
  `not_current`). See [debugging](../../../.agents/skills/sheavly/debugging.md) for reading them with `jq`.

## Hosting it elsewhere

The API is built so it can move off localhost later: the bind address is a setting, the token is
only ever a header, a dropped subscription resumes from the cursors its client kept, and the routes are web-standard
`Request`/`Response`. What hosting it for others still needs (TLS, users, a sandbox per
workspace) is still to come.
