# Serving conversations

`npm run serve -w @sheavly/backend` serves conversations over HTTP to any UI in another process:
the terminal, an editor, a web page, a script. Each conversation runs on its workspace's profile,
with its own switch between that profile's models (so changing its model leaves the others alone),
and the run [harness.md](harness.md) describes. The
routes, streams and errors are in [the API](api.md).

## `runServer`

The whole start is one function, `runServer({ env, args, exit })` in
`src/run-server/run-server.helper.ts`; `src/serve.ts` only calls it, so `npm run serve` is that
call. `env` and `args` default to the process's own (`process.env`, the arguments after the
script) and `exit` to `process.exit`; a command in the same process passes its own. The steps and
their order are the contract: the startup-signal guard is installed before anything is taken, the
backend is built (every setting error comes here) before the lock is claimed, the lock before
anything listens or prints, the stop handlers before the guard comes off, and the `listening`
line last. A refused start (another server holds the lock) calls `exit(1)`, a failing setting or
listen throws. It resolves once the server listens and keeps the process alive.

The start itself is `startServer` (`src/run-server/start-server.helper.ts`): from settings already
parsed it builds the server, takes the lock, listens and publishes the file, and returns what is
running, or says it was refused. It installs no signal handler, prints nothing and never exits.
`runServer` is that plus what makes a process of it: the settings, the startup guard, the stop
handlers (`stopOnSignals`), the `listening` line and the exit. `closeServer` takes a started
server down in the order clients and a successor need: out of the file, stop listening, close
every conversation, then the lock.

## A server for a command that goes on living

`startEmbeddedServer({ env, log, exit })` (`src/run-server/embedded-server.helper.ts`, an entry the
launcher imports) starts a server in a process that is not a server: a command that needs one for
a while, and then ends or does something else. `sheavly setup` is the one that does. It builds on
`startServer`, and differs from `runServer` where a caller that goes on living needs it to:

- It always listens on `127.0.0.1` on a port the OS picks, with a token it makes (the caller's
  `SERVER_HOST`, `SERVER_PORT`, `SERVER_TOKEN`, `SERVER_ALLOW_REMOTE_SETUP`,
  `SERVER_DISCOVERY` and `SERVER_EXIT_WITH_PARENT` are replaced, never used), takes the home's
  one-server lock and publishes its discovery file. A caller finds it as it finds any server, with
  the finder and its handshake; the token is not returned, printed or stored by
  `startEmbeddedServer` (what it returns is the address, `url`).
- It prints nothing: the caller owns the terminal. What the server logs while it starts goes to
  `log`.
- It does not end the process. `close()` takes it down in the order `closeServer` has (the lock is
  released even when a conversation fails to close) and then takes its signal handlers off, so a
  process with nothing else left ends by itself; closing twice is closing once. A SIGINT, SIGTERM
  or SIGHUP before that, or during the close, waits for it and then calls `exit` with the usual
  code (130, 143, 129); a second one calls `exit` at once.
- It returns `refused`, with the message of the server that holds the lock, rather than exiting,
  and a failing setting or listen throws with the lock released and no handler left.

## Settings

| Setting                     | Default                                  | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SERVER_HOST`               | `127.0.0.1`                              | Where it listens. It runs commands for whoever reaches it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SERVER_PORT`               | `4310`                                   | The port. Unset, `4310` moves to a free port when taken; `0` picks a free one; both fall back to 20000-32000 when the OS has none. An explicit port that is taken fails, never moves. The printed `→ listening on` address is the one used                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `SERVER_TOKEN`              | made per run                             | The bearer token every request carries; at least 32 characters                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `SERVER_EXIT_WITH_PARENT`   | off                                      | `true`: stop when stdin closes (the UI that started it is gone). Such a server takes no lock and writes no file, even while another server runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `SERVER_DISCOVERY`          | `true`                                   | `false`: take no one-server lock and write no discovery file. Only `true` and `false` are accepted. See "One server per home" below                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SERVER_ALLOW_REMOTE_SETUP` | off                                      | `true`: take model keys and grant trust even when listening beyond this machine (`SERVER_HOST` not loopback); only behind TLS                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `SERVER_ALLOWED_HOSTS`      | none                                     | Comma-separated host names a remote server is reached by (`myhost.example`; no scheme, port or path), besides `localhost`, `127.0.0.1`, `[::1]` and the name `SERVER_HOST` is bound to. A request for any other `Host` is refused with `403 forbidden`; the port is never compared. A server bound to `0.0.0.0` needs its names here, and `0.0.0.0` is never a name (the URL it prints is not one to connect to)                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SERVER_ALLOWED_ORIGINS`    | none                                     | Comma-separated web origins the server stops refusing (`https://app.example`, `http://localhost:5173`; scheme, host and a port that is not the scheme's own, no path, no `*`). A request that carries any other `Origin` is refused with `403 forbidden`. It only lifts the refusal: the server sends no CORS headers, so a listed page still cannot read an answer or send the token. The terminal and other non-browser clients send none                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `WORKSPACE_ROOT`            | the folder                               | The folder a conversation works in when its start names none: file tools, AGENTS.md, skills and `.sheavly/` hooks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `MAX_TURNS`                 | no limit                                 | Model calls a prompt may make, per session. In the settings file: `backend.max-turns`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `MAX_IDLE_SUB_AGENTS`       | `16`                                     | The most idle sub-agents each agent keeps of those it started, counted for each extension on its own: past it the least recently active one is closed (never one that is running, owes a report, or has an approval or a message waiting), and the model is told it was closed when it next uses its id. A whole number from `0` to `250`; `0` turns the cap off. A start that finds no room closes an idle one of the starter's own whatever this says. In the settings file: `backend.max-idle-sub-agents`                                                                                                                                                                                                                                                                                                                                                                            |
| `IDLE_SUB_AGENT_TIMEOUT_MS` | off                                      | How long an idle sub-agent may stay idle, in milliseconds, any positive whole number up to `31536000000` (365 days), as short as you ask: one idle for longer is closed, least recently active first, never one that is running, owes a report, or has an approval or a message waiting. The model is told it was closed when it next uses its id. A message or a run starts the count again. An agent with others under it is closed only when all of them are past the time. The time is wall-clock, a computer's sleep included: one that wakes closes everything past it at once. A look is made every quarter of the time, at most once a second and at least once a minute, so a close can be late by that much. A reopened conversation closes the restored agents already past it when it opens. `0` or unset is off. In the settings file: `backend.idle-sub-agent-timeout-ms` |
| `WEB_FETCH`                 | `true`                                   | `false`: omit public web reading from main and sub-agents; only `true` and `false` are accepted. In the settings file: `backend.web-fetch`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `WEB_SEARCH`                | `true`                                   | `false`: omit web search from main and sub-agents; otherwise uses free keyless search with no signup or API key, trying several backends in turn. In the settings file: `backend.web-search`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `WEB_SEARCH_BACKENDS`       | `tavily,tinyfish,exa,parallel,wikipedia` | Comma-separated order the keyless search backends are tried in (`firecrawl` is also available). In the settings file: `backend.web-search-backends`, as the same comma-separated string                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `SUMMARY`                   | `true`                                   | `false`: never summarize a long history, in the main run or a sub-agent; only `true` and `false` are accepted. In the settings file: `backend.summary`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `CONTEXT_WINDOW`            | each model's                             | A whole number of tokens: the window every model is told it has, instead of its file's. For a check that must reach the summary trigger without a long run. In the settings file: `backend.context-window`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `MODEL_CALLS_FILE`          | none                                     | Appends each model call's full request there, one JSON line each                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `SHOW_MODEL_CALLS`          | off                                      | `true`: prints each model call (task, tools, system prompt) as sent                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `SHEAVLY_HOME`              | `~/.sheavly`                             | The user's folder: profiles, models, keys, conversations and trusted workspaces                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `SHEAVLY_TRUST_FILE`        | in the folder                            | Where trusted workspaces are remembered, if not `trusted-workspaces.json` in `SHEAVLY_HOME` (the workbook's checks use a throwaway one)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

The models and keys are in the user's profile, not here, and not in a `.env`: see
[models and keys](harness.md#models-and-keys). How a model call is sent (`MODEL_RESPONSE_TIMEOUT_MS`,
`MODEL_RETRIES`, `MODEL_RETRY_DELAY_MS`, `MODEL_OFFLINE_TIMEOUT_MS`, `MODEL_PROBE_URLS`) is in [harness.md](harness.md#settings). `--trust` trusts
the workspace's `.sheavly/` folder: its hooks, and a `.sheavly/settings.json` even when there are no
hooks (see "Layered extension settings" in [harness.md](harness.md#the-run)):
`npm run serve -w @sheavly/backend -- --trust`. It is the only argument the server reads
(`SERVER_ARGUMENTS`): any other exits 1 with `Unknown argument "--it"` before the lock, the file or
a token, so a mistyped flag never starts a server. The message names an option as typed
(`--key=…` for one with a value) and only the length of anything else, which may be a secret
pasted in the wrong place. The `settings.json` files of the user's folder
(`SHEAVLY_HOME`) are read at each conversation's start.

Without `SERVER_TOKEN` it makes one and prints it once, at start, when its output is a terminal.
Anywhere else (a service's journal, a pipe, a log file) it prints that it made one and did not
show it, because text there is kept and read by others: the discovery file holds the token, which
is how a client finds it. Once it listens it prints
`→ listening on <url>`, last. Ctrl+C, SIGTERM, closing the terminal or (with
`SERVER_EXIT_WITH_PARENT`) its stdin closing stops it, and with it every conversation's prompts,
background tasks and processes. Skills that didn't load, and each model call with
`SHOW_MODEL_CALLS`, go to stderr.

## Settings in the global settings file

A server that runs on its own (a service, a login item) has no terminal to pass it environment
variables, so the settings that shape a run and a model call can also come from the global settings
file, `<SHEAVLY_HOME>/settings.json`, the file that holds an extension's settings, under the names
of the `backend.` namespace:
`{ "settings": { "backend.max-turns": 40, "backend.web-search": false } }`. A list is a
comma-separated string, as in the environment (the file holds strings, numbers and booleans only).
The `backend.` prefix belongs to these settings: the backend takes every `backend.` key out of the
global and the profile file before an extension's settings are layered, so an extension must not
name a setting of its own that way.

| File key                            | Environment variable        |
| ----------------------------------- | --------------------------- |
| `backend.max-turns`                 | `MAX_TURNS`                 |
| `backend.max-idle-sub-agents`       | `MAX_IDLE_SUB_AGENTS`       |
| `backend.idle-sub-agent-timeout-ms` | `IDLE_SUB_AGENT_TIMEOUT_MS` |
| `backend.summary`                   | `SUMMARY`                   |
| `backend.web-fetch`                 | `WEB_FETCH`                 |
| `backend.web-search`                | `WEB_SEARCH`                |
| `backend.web-search-backends`       | `WEB_SEARCH_BACKENDS`       |
| `backend.context-window`            | `CONTEXT_WINDOW`            |
| `backend.model-response-timeout-ms` | `MODEL_RESPONSE_TIMEOUT_MS` |
| `backend.model-retries`             | `MODEL_RETRIES`             |
| `backend.model-retry-delay-ms`      | `MODEL_RETRY_DELAY_MS`      |
| `backend.model-offline-timeout-ms`  | `MODEL_OFFLINE_TIMEOUT_MS`  |
| `backend.model-probe-urls`          | `MODEL_PROBE_URLS`          |

The order is the file, then the environment: a variable that is set and not empty wins over the
file (an empty one means unset, so the file's value stands), and the default applies when neither
sets it. Both are read once, at start, and checked by the same rules: the file's value is turned
into the text the variable would hold, so a number is `300` and a boolean `true`. A value in the
file that is not valid, a `backend.` name that is not in the table (a typo is never ignored), a
list that is not a string, a file that is not valid JSON or cannot be read: the start fails, and the
message names the file and the key (`backend.max-turns`), never the value. An invalid environment
variable keeps its own message, naming the variable. A missing file sets nothing.

These stay environment-only, each for a reason:

- `SERVER_HOST`, `SERVER_PORT`, `SERVER_ALLOWED_HOSTS`, `SERVER_ALLOWED_ORIGINS`,
  `SERVER_DISCOVERY`, `SERVER_ALLOW_REMOTE_SETUP` and `SERVER_EXIT_WITH_PARENT` belong to one
  process, not to the user: two servers on one machine, or an embedded one, differ in them.
- `SERVER_TOKEN` is a secret that must not live in a plain configuration file.
- `SHEAVLY_HOME` locates the file, so the file cannot hold it.
- `WORKSPACE_ROOT` is the folder one process was started in.
- `SHEAVLY_TRUST_FILE` says where trusted workspaces are remembered, which must be outside every
  repository so that a repository cannot trust itself; the workbook points it at a throwaway
  file for each run, so a run never touches the user's trust.
- `SHOW_MODEL_CALLS` and `MODEL_CALLS_FILE` are debugging switches, not configuration.

Only the global file sets these: the file of a profile and a workspace's `.sheavly/settings.json`
never do. A `backend.` name in a profile's file is dropped without a word and does not apply; in a
workspace's file it is reported as not declared, without its value, and does not apply. A
repository would otherwise control cost, turn limits, network access and the addresses a probe
asks. The global file is the only file layer for these settings.

## One server per home

A server that is not `SERVER_EXIT_WITH_PARENT=true` and has not `SERVER_DISCOVERY=false` takes its
home's one-server lock once its settings are checked, before it listens, prints or writes anything. When another
server holds it, it prints that server's pid, version and address to stderr (never its token) and
exits with 1, having listened for no requests, written no file and changed nothing but its own
lock probe (a socket made briefly in the runtime folder). It prints that only once the first server
has published its file: when two servers start at the same moment the loser can see the lock held
before the file exists, and prints `A Sheavly server holds the lock at <path>; its discovery file
could not be read (it has not written one yet)` instead, still with exit 1 and nothing on stdout.
A setting that is wrong exits 1 before the lock is taken, so it leaves nothing behind.
Once it listens it writes `server.json` (its URL, token, instance id, pid and versions) in a
private folder: under `$XDG_RUNTIME_DIR/sheavly/<hash>` when that is usable, otherwise in the
home. A wildcard `SERVER_HOST` (`0.0.0.0`, `0`, `::`, `::0` and the other spellings of it) is
published as `127.0.0.1`. A `SERVER_HOST` that the URL parser rejects or the file's schema refuses
(a zone id such as `fe80::1%eth0`, a host with non-ASCII letters) is published as given and the
file is then refused: the server runs with a warning and is not discoverable. On a normal stop it
removes the file and then lets go of the lock; so does SIGINT, SIGTERM or SIGHUP while it is still
starting, after which it listens, writes and prints nothing more and exits with the usual code. A second signal while it stops exits at
once and leaves them; a killed server leaves them too, and the next one replaces them. When the
lock or its folder cannot be used, it warns on stderr and serves without them.

The default port moves silently when `4310` is taken, so a UI reads the URL from `server.json` (or
the `listening` line) and does not hard-code `4310`; the server prints one line before `listening`,
`→ port 4310 is taken, so this server listens on <port> instead`, when that happens.

One server per home holds for processes that see the same runtime directory: the lock and the file
are under `$XDG_RUNTIME_DIR` when that is usable and in the home otherwise, so two servers for one
home with a different `XDG_RUNTIME_DIR` (one set and one unset, or two values) do not see each
other's lock. A systemd service and an SSH shell can differ: set the same variable in the service.

## A UI that starts its own

The terminal starts a backend for itself: `npm run serve` of this workspace, by package name, on
`127.0.0.1` with `SERVER_PORT=0`, a token it made, and `SERVER_EXIT_WITH_PARENT=true`, so the
backend stops when the terminal does, even killed. It reads the URL from the `listening` line. Any
UI can do the same, or connect to one already running.

## An example session

```bash
T=<the token>
U=http://127.0.0.1:4310  # only if 4310 was free: otherwise the `listening` line or server.json has the port

# Start a conversation, or find the ones running (another UI may have started one).
curl -s -H "authorization: Bearer $T" $U/conversations
ID=$(curl -s -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{}' $U/conversations | jq -r .id)

# What the run is: workspace, models, trust.
curl -s -H "authorization: Bearer $T" $U/conversations/$ID

# Follow the conversation's tree from another terminal (QUERY, with the channels in the body),
# answering approvals: without a client that says `approvals: true` on the tree, an approval is
# refused at once. A node's channel is followed the same way, by its id (see the tree).
curl -N -X QUERY -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"subscriptions":[{"channel":"tree","from":"start"}],"approvals":true}' \
  $U/conversations/$ID/subscribe

# Send a prompt. It is answered at once ({"status":"started"}, or "queued" behind what runs);
# what it does comes on the channels above.
curl -s -X POST -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"text":"What is in this folder?"}' $U/conversations/$ID/prompts

# The history, and the skills a prompt can run (all, or those a search matches).
curl -s -H "authorization: Bearer $T" $U/conversations/$ID/messages
curl -s -X QUERY -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"search":"review"}' $U/conversations/$ID/skills

# Stop the running prompt, then close the conversation.
curl -X POST -H "authorization: Bearer $T" $U/conversations/$ID/stop
curl -X DELETE -H "authorization: Bearer $T" $U/conversations/$ID
```

A TypeScript UI uses the typed client instead: `createClient({ url, token })` from
`@sheavly/client/client/client.helper`, with `subscribeChannels` for the channels.
