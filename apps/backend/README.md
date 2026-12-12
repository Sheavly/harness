# @sheavly/backend

The harness backend: it builds each conversation from its settings (provider and model, tools,
hooks, workspace trust) and serves them to every UI over HTTP. This is where a run's choices
live; a UI decides only how to show it, and none is built into the backend. Runs include
`web_search` backed by a fallback chain of free keyless backends (Tavily, TinyFish, Exa, Parallel,
Wikipedia) without signup, ordered by `WEB_SEARCH_BACKENDS`; `WEB_SEARCH=false` disables it.
Embedding apps can inject a different search backend or a keyed one.
Coding runs and their sub-agents share dedicated `glob`/`grep` discovery, the reading/editing/deletion
tools and enabled web tools. Children get their own task tools, including `await_tasks`, even at
the nesting limit. Restart an already running backend after updating its tool composition.

```bash
npm run serve -w @sheavly/backend                  # from source; prints the URL and, to a terminal, a token
```

It calls the real model API, so it costs money. The models and keys it uses are the user's, in
`~/.sheavly` (see [models and keys](docs/harness.md#models-and-keys)), not in the environment or a
`.env`. A UI that starts its own backend (the terminal does) passes its settings in the environment and reads the
`→ listening on <url>` line it prints once ready. A server that runs on its own reads the same
run and model-request settings from the global settings file, `<SHEAVLY_HOME>/settings.json`
(`backend.max-turns`, `backend.web-search`...), with the environment overriding it; the server's own
settings (address, token) stay in the environment
([which is which](docs/serve.md#settings-in-the-global-settings-file)).
What a conversation has used (reported tokens and recorded cost estimates, per node and in total,
and how full each agent's context is) comes from `GET /conversations/{id}/usage` and the `usage`
channel; the conversation's details carry none. Missing usage leaves the context count unknown. Optional model
`pricing` supplies USD per million token rates for
ordinary input, output, cache reads and cache writes; missing rates remain unknown. Optional model
`contextWindow` is the window the agent is told, any positive size: 300,000 tokens when unset,
and UIs offer "300k" and "1M". Optional model `native` lists the media types the model takes as
they are, narrowing what its adapter sends: `[]` marks a text-only model, which is given text and
placeholders instead of images (`withModelNative`). **A text-only model must set `native: []` in
its model file**, unless the setup catalogue knows it: without `native` the adapter's full image
list applies, so a text-only model on a Chat Completions endpoint would be sent images. A catalogue
entry (`SETUP_MODELS`) may carry its own `native` (today `deepseek-v4-flash`: `[]`, since its
endpoint answers 400 to an image); the backend uses it for a model file with no `native` of its
own, matched by the model's `identity.model`. A model the catalogue does not list, or lists without
`native` (DeepSeek V4.1 Flash takes images), keeps the adapter's list. A client is told what the
model in use sees: `GET /conversations/:id` reports `model.native` (from the live provider, so it
follows `PUT /model`), and a prompt with an image the model cannot take is answered with
`attachmentNotices` and its `prompt_started` carries them: a warning, never a refusal
([api](docs/api.md)).

A prompt may carry attachments (inline base64, or a reference of the conversation's own file). Each
harness builds one registry of the attachment types a run understands (the core's images and what
its extensions contribute) and each conversation keeps its files in its own store, under its
profile and folder, so deleting the conversation deletes them ([attachments](docs/harness.md#attachments)).
A file that cannot be kept refuses the prompt before it has any effect. A file can be uploaded
first, as the raw body of `POST /conversations/:id/attachments` (up to 32 MiB, bounded while it
streams) and named in a prompt by its reference, and downloaded again from
`GET /conversations/:id/attachments/:attachment` as a download with the type stored for it, never
rendered; an inline file in a prompt is for small ones (the prompt's JSON body is at most 5 MB).
Each way a file is refused has its own error code ([files](docs/api.md#files)).

The ordinary SSE stream also carries structured `harness_notice` events before model calls.
Every UI receives the shared protocol payload without a special endpoint or provider imports
and chooses its own presentation. Notices are not assistant messages or model-facing prose.

A prompt ends when the model finishes, even while background commands or sub-agents run; only
`await_tasks` keeps it open. When finite work finishes while the conversation is idle, the
conversation starts a run itself to deliver the notice, and its entries arrive on the
main agent's channel and the tree (`QUERY /conversations/{id}/subscribe`), which a UI follows
while idle.
Persistent services (started with `start_service`) never wake it; their notice reaches the next
prompt. Closing the conversation stops its remaining background work.

A finished task or sub-agent is a persistent notice: the same typed payload (the sub-agent's card
data and whole report, or the task's snapshot) is sent as a `harness_notice` event and stored in
the conversation's history as a `notice` entry, so a reopened conversation returns it from
`GET /conversations/:id/messages`. With `await_tasks`, a `tasks-finished` notice retains the
reason and member notices together, delivered only when the entire group finishes. The backend
adds nothing to it; the stores keep it as written.

| Folder                | What it holds                                                                                                                                                                                                                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `harness/`            | What a run includes (`createBackendHarness`), each served conversation (`servedConversation`), the settings                                                                                                                                                                                                              |
| `api/`                | The HTTP API (`createApiApp`): every route of `API_ROUTES` with its handler, the token, SSE, errors                                                                                                                                                                                                                      |
| `discovery/`          | Whether a server takes the one-server lock and writes its discovery file, and what it publishes                                                                                                                                                                                                                          |
| `run-server/`         | `runServer`: settings, `Conversations`, the API, the lock, and shutting it all down, as one function; `startServer` is its start, for a caller that ends the process itself                                                                                                                                              |
| `restore-compare/`    | `compareStoredRestores`: restores a copy of a stored conversation from the stream an earlier release left (read only) and from its channels and reports only whether they are equal, the fields that differ and counts                                                                                                   |
| `compare-restores.ts` | The command that runs it on a copy (its header has the command); it refuses a folder under `~/.sheavly` and a copy holding a symbolic link, and exits 2 for any refusal or error                                                                                                                                         |
| `format-census/`      | `scanFormatCensus`: counts, read only, the conversations of a home or a folder per format version, how many are below the current one and which step's own check (`applies`/`satisfied`, over files that throw on a write) stops the chain, how many have no usable tree or a stream, how many folders it could not read |
| `format-census.ts`    | The command that runs it (its header has the command and what it does not check, `--json` prints the counts); it writes nothing, opens no store and runs no step, and exits 2 for a wrong call, a folder with no conversation folders or a failure                                                                       |
| `serve.ts`            | The entry point: it only calls `runServer`                                                                                                                                                                                                                                                                               |

The `sheavly` command (`apps/sheavly`, the launcher) starts the server in its own process, so the
backend exports `@sheavly/backend/run-server/run-server.helper` (`runServer({ env, args, exit })`,
the process's own by default; [serving](docs/serve.md#runserver)),
`@sheavly/backend/run-server/embedded-server.helper` (`startEmbeddedServer`, a loopback server for
a command that goes on living;
[serving](docs/serve.md#a-server-for-a-command-that-goes-on-living)) and, for that command's
tests, from source only, its server-process fake and its types (`testing/serve-process.fake`,
`testing/serve-process.types`) and the fakes the finder's tests meet: a held lock with a
discovery file for any address (`testing/held-server.fake`), listeners that record what they
are sent (`testing/recording-server.fake`, `testing/recording-server.types`), and the check
that one was asked only the handshake and never sent the token
(`testing/handshake-only.fake`). Nothing else is public:
the layout check refuses an export `LAUNCHER_ENTRIES` doesn't list
(`packages/eslint-config/docs/layout.md`).

## Docs

- [Serving conversations](docs/serve.md): its settings, how a UI starts it, an example with `curl`.
- [The API](docs/api.md): the routes, streams, resuming, approvals, errors and security.
- [What a run includes](docs/harness.md): the tools, hooks and settings, and why here.
