# How Sheavly is shipped

Sheavly is meant to be installed with one command, to run one backend per user as an always-on
service, and to let any front end connect to it. This page records how that is decided. The rest of
the docs describe what exists; this one also records what is decided and not built yet. Sections
that describe something not built say "will", and the table says which entries are built. When an
issue below lands, its entry changes from decided to built and points at the doc that describes it.

The work is tracked as one feature, [#387](https://github.com/Sheavly/harness/issues/387), with a
sub-issue for each piece. Where this page decides something the sub-issue does not yet say, the
section says so, and the sub-issue must be updated to match.

Publishing to npm is on hold: the first public release waits. What comes first is the work that
changes how Sheavly runs, the always-on server, the `sheavly` command and the service, because
the rest is built on it. The publishing decisions below are kept so they are not lost, and they
wait with it.

## What is built today

- **The backend serves many conversations at once** over HTTP, on `127.0.0.1` by default (port
  4310, which moves to a free port when it is taken, with a line on stdout before `→ listening on`
  saying so; a port asked for with `SERVER_PORT` never moves, so a front end finds the server through
  the discovery file and does not assume 4310), and every route needs a bearer token (see [the API](../apps/backend/docs/api.md)). A
  second front end can follow a conversation that is running, through its channels (the subscribe route).
- **A terminal can connect to a running backend** with `BACKEND_URL` and `BACKEND_TOKEN`, and
  otherwise starts its own on a free port with a token it makes, which stops when the terminal
  does (`SERVER_EXIT_WITH_PARENT`). That is the development mode and it stays.
- **Closing a conversation stops its prompts, tasks and processes.** The backend closes every
  conversation when it is stopped by a signal or when the front end that started it goes away, not
  when it crashes or is killed. The terminal closes its conversation when it exits normally.
- **The user's data** is under `~/.sheavly` (`SHEAVLY_HOME` moves it): profiles, models, keys,
  conversations, trust and settings (see [storage](../packages/storage/docs/design.md)).
- **The protocol has a version.** It is a semantic version, the version of the `@sheavly/protocol`
  package, in one place: the contract files, the backend and the client all read that value. Two
  versions are compatible when they are on the same breaking line (the same major from 1.0.0, the
  same major and minor below it); a patch difference always is. When they are not, the message says
  which side is older and what to do.
- **Two routes answer without a token:** `GET /health` (only that the server is up, its server
  version and its protocol version) and `QUERY /handshake` (a proof, under the token, of a nonce,
  the instance id and the protocol version). Every other route still needs the token, and the
  contract marks the two with `public: true`.
- **The client can verify a server** before it trusts it: `verifyServer` in `@sheavly/client` asks
  the handshake with a fresh nonce, through a client that has no token and so cannot send one,
  and checks the proof. The token is in no request it makes. The finder below takes it as an
  injected function, and `sheavly chat` passes it. The server makes its instance id at each start
  and writes it in the discovery file.
- **The discovery file and the one-server lock are built, and the backend uses them.** The library
  is in `@sheavly/storage` (and the file's schema in `@sheavly/protocol`): a writer, a safe reader
  of one folder, a lock held as a listening socket, and `ServerPresence`, which orders them and
  turns every failure but "another live server holds the lock" into a warning. A backend that is
  always on (not `SERVER_EXIT_WITH_PARENT`, and not `SERVER_DISCOVERY=false`) takes the lock once
  its settings are checked and before it listens, prints or writes anything, refuses to start
  when another server holds it, and writes the file once it listens.
- **A finder for the running server is built, and `sheavly chat` uses it.** `findRunningServer`
  (`@sheavly/storage`, `server-finder/`) looks in the runtime folder and then the home folder,
  reads the file through the safe reader, asks the lock (`probeServerLock`) whether a server
  holds it, and only then calls the handshake, which is passed in as a function because a library
  package may not depend on `@sheavly/client`; an app passes `verifyServer`. It returns the token
  only for a server that proved it holds it, and it reads and probes only. It is covered by tests
  with real servers and real listeners. `sheavly chat`, `sheavly doctor`
  ([#392](https://github.com/Sheavly/harness/issues/392)) and `sheavly connection`
  ([#414](https://github.com/Sheavly/harness/issues/414)) call it, and so does
  `sheavly conversations`. Every workspace but the server
  reaches the server only through it, with `verifyServer`: `harness/server-through-finder` fails
  source that imports the discovery file, the lock or the runtime folder directly, or calls the
  finder without `verify: verifyServer`. `connectBackend` and
  `npm run dev:terminal` **never read the discovery file**, and a lint restriction keeps
  `connectBackend` from importing the finder; `BACKEND_URL` and `BACKEND_TOKEN` skip the file as
  before.
- **A terminal's `--trust` reaches a backend that was already running.** When the terminal only
  connected (`BACKEND_URL`), it sends the trust request for its own folder before its conversation
  starts, and the conversation opens in that same folder, so what is trusted is what runs; a
  backend it started already got `--trust` as its own flag. A refused or failed request is
  reported, naming the folder and never the token, as one line of at most 200 characters; a
  backend that does not answer in 10 s fails the start.
- **The `sheavly` command exists and runs from the checkout** (`apps/sheavly`, the one workspace
  named `sheavly`): `npm run sheavly -- --version`, `--help`, `serve`, `service`, `chat`,
  `connection`, `setup` and `doctor`, or `node apps/sheavly/dist/cli.js` after `npm run build`. It imports the backend's
  `runServer` and the terminal's `runTerminalChat` and `runTerminalSetup` in its own process, through the launcher exception to "nothing imports an app" (`sheavly.launcher`, limited to the
  apps and entry files `LAUNCHER_ENTRIES` lists; see the layout doc in `@sheavly/eslint-config`). `serve`
  starts the server exactly as `npm run serve` does (the same settings, lock, discovery file,
  output and stop), and `chat` runs the terminal on the user's running server, found through the
  discovery file and proven by its handshake before the token is used; with none it says so, says
  to run `sheavly serve` in another terminal and starts nothing, and `BACKEND_URL` and
  `BACKEND_TOKEN` still name a server instead. `setup` runs the terminal's setup wizard on that
  same verified server and ends, or with none running starts a short-lived one of its own for the
  wizard (it ignores `BACKEND_URL`, since it sends a provider key),
  `doctor` reports what is installed, what runs and what is wrong, and `connection --json`
  prints the verified connection of the running server as one line of JSON for a front end in
  another repo, so it need not read the home folder or repeat the safe read of the file: the
  token is in that line, so it is a secret and `--json` is required. With `BACKEND_URL` and
  `BACKEND_TOKEN` set it prints those, marked `"source": "environment"` and unverified, since the
  handshake needs the instance id that only the discovery file holds.
  The package is not packed or installed yet ([#450](https://github.com/Sheavly/harness/issues/450)),
  and `update` is not built.
- **Every package is private** and is consumed from source inside this repository. They start at
  version `0.0.0`; the protocol is at `0.1.0`, taken with the wire model, and each workspace that
  depends on a package names the version it has now.

## Decisions

| Decision                                                                                      | Status            | Built by                                                                                                     |
| --------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ |
| The npm scope is `@sheavly` and the command is `sheavly`                                      | decided           | [#82](https://github.com/Sheavly/harness/issues/82), [#392](https://github.com/Sheavly/harness/issues/392)   |
| Each package has its own version, released with changesets                                    | decided           | [#396](https://github.com/Sheavly/harness/issues/396)                                                        |
| Every package is public except `@sheavly/eslint-config`; `dist/` and docs only                | decided           | [#82](https://github.com/Sheavly/harness/issues/82)                                                          |
| `sheavly` is a thin package that runs the backend and the terminal                            | decided           | [#392](https://github.com/Sheavly/harness/issues/392)                                                        |
| One backend per user, always on, that every front end connects to                             | decided           | [#390](https://github.com/Sheavly/harness/issues/390), [#393](https://github.com/Sheavly/harness/issues/393) |
| A conversation outlives its terminal, and `--resume` attaches and replays it                  | decided           | [#399](https://github.com/Sheavly/harness/issues/399), [#392](https://github.com/Sheavly/harness/issues/392) |
| `sheavly chat` starts the installed service, or says how to install it                        | decided           | [#392](https://github.com/Sheavly/harness/issues/392)                                                        |
| Which extensions load is chosen per workspace, fixed when a conversation starts               | decided           | [#400](https://github.com/Sheavly/harness/issues/400)                                                        |
| Unattended work has no cap; the server sends a desktop notification if enabled                | decided           | [#401](https://github.com/Sheavly/harness/issues/401), [#399](https://github.com/Sheavly/harness/issues/399) |
| The first public release is on hold                                                           | decided           | [#82](https://github.com/Sheavly/harness/issues/82), [#396](https://github.com/Sheavly/harness/issues/396)   |
| A front end finds it through a discovery file, and verifies it before trusting                | decided           | [#390](https://github.com/Sheavly/harness/issues/390)                                                        |
| Front ends use only the API; stored files are private to the harness                          | decided           | [#452](https://github.com/Sheavly/harness/issues/452), [#451](https://github.com/Sheavly/harness/issues/451) |
| The server listens on loopback and every route needs a token, except health and the handshake | built today, kept | [the API](../apps/backend/docs/api.md)                                                                       |
| The service is a systemd user unit on Linux first                                             | decided           | [#393](https://github.com/Sheavly/harness/issues/393)                                                        |
| Node 24 and up; Linux is the first and only tested system                                     | decided here      | [#393](https://github.com/Sheavly/harness/issues/393)                                                        |
| `sheavly update` finds a release in the npm registry, and is off until the user enables it    | decided here      | [#474](https://github.com/Sheavly/harness/issues/474)                                                        |
| Stored data is versioned and migrated on upgrade                                              | decided           | [#391](https://github.com/Sheavly/harness/issues/391)                                                        |
| The backend's own settings come from the global settings file, the environment overriding     | built today, kept | [the backend's settings file](../apps/backend/docs/serve.md#settings-in-the-global-settings-file)            |

### Names

Packages are published to npm under the `@sheavly` scope, and the command a user runs is
`sheavly`. The scope is an npm organization and the `sheavly` name is a package; both are meant for
the project's maintainer, and the name is not reserved until the first release (see Updating).
Reason: one scope keeps the packages together and stops others publishing
packages that look like ours under it.

### Versions and releases

Each package has its own version, so a package that did not change is not released again. Reason:
the packages change at different rates, and a release that bumps everything hides which change
matters.

A change to a published package will carry a changeset: a small file that names the packages it
changes, how (patch, minor or major) and one line for the changelog. A release workflow will collect
them in a "Version Packages" pull request that bumps the versions, rewrites the ranges of the
packages that depend on them and writes a changelog for each; merging it publishes. Prereleases go
to a `next` tag by entering the changesets prerelease mode, scoped packages are published with
public access, and packages are published from CI with npm provenance, after an approval. Below
1.0.0 a minor version may break, as semantic versioning allows.

### Which packages are public

Every workspace is published except `@sheavly/eslint-config`, which is this repository's own
tooling. `@sheavly/testing` is public so that authors of extensions can use its fakes. All the
other packages, including the two apps, `@sheavly/backend` and `@sheavly/terminal`, and the
built-in extensions, are public so that a downstream front end can use the backend as a library. A
published package contains `dist/` and its docs, and no source, tests or fakes. Reason: this is the
point of the layers: another project can build on a part without taking the rest.

Once a version is published it is permanent: a number can never be reused, a bad release is fixed
by a new version and a deprecation, and the extension contract is public from the first release of
`@sheavly/extension`. [#82](https://github.com/Sheavly/harness/issues/82) lists the eslint config as
public and leaves the registry open, and must be updated to match this page; it must also give the
two apps and `@sheavly/testing`, which have no `prepack` or `files` yet, the same setup as the
libraries.

### The `sheavly` package

`sheavly` is a thin package: its command imports the backend and the terminal, and will depend on
the built-in extensions, `@sheavly/agents`, `@sheavly/coding` and `@sheavly/web`, once something
in the command composes them (today the backend does, and an unused dependency fails the dead-code
check). It holds the command line and nothing else, so that the backend and the terminal stay
usable on their own. It is built as the workspace `apps/sheavly`, the one launcher: the layout
lets exactly that workspace depend on apps, and the backend and the terminal export only the entry
files it runs (`runServer`, `runTerminalChat`, `runTerminalSetup`). This is a decision of this page, and
[#392](https://github.com/Sheavly/harness/issues/392) must be updated to match.

### One backend per user

The backend will run once per user and keep running without a terminal. Every front end, the
terminal now and an editor later, connects to it. Reason: the user's data, models and keys are
per user, so one process owns them and every front end sees the same conversations. A tool server
such as an MCP server may also need credentials or a sign-in, and those belong in one place that
every front end uses, not in each terminal.

### Starting it

`sheavly chat` looks for the server through the discovery file, with the finder (see "The
discovery file"). Until the service exists, when none is running it says why for each folder it
looked in and tells the user to run `sheavly serve` in another terminal, and starts nothing. Once
the service exists, when none is running and the service is installed, it starts the service.
When the service is not installed it says so and tells the user to run `sheavly service install`; it does not start a private server of its own, so there
is one server and nothing is lost when a terminal closes. That the first command a new user runs
ends in an instruction is deliberate. A discovery file whose process is gone, whose lock is free
or whose handshake fails counts as no server, and the client does not send the token to it (a
server that relays the handshake to the real one is the exception, see "The boundary"). When the
service is installed but does not start, `sheavly chat` waits for the handshake, then says so and
where the log is, and still does not fall back to a private server. Where the service is not
supported, which is macOS and Windows until their service exists, it says so and points to
`sheavly serve` in another terminal. A development checkout can still start a backend per
terminal, as it does today.

`sheavly setup` is the one exception to "no private server"
([#473](https://github.com/Sheavly/harness/issues/473)). With nothing running at all and a
terminal to ask in, it starts a server of its own for as long as the wizard runs, on loopback and
a port the OS picks, with a token of its own, and stops it when the wizard ends. The reason for
the rule does not apply to it: setup opens no conversation, so nothing is lost when its server
goes. It finds that server through the discovery file and the handshake like any other, so the
key still goes only to a server that proved it holds the token, and it starts none for a server
of another protocol, without a terminal, or while another server holds the lock. A first run, and
a pane of another front end that runs `sheavly setup` as its one program, therefore need no
second terminal. `chat` keeps refusing, and a server for `chat` that outlives it
waits for the detach semantics of #399 and the one-server limit of #443. While setup's server
runs it is findable, so a client that starts in that time uses it and loses it when setup ends:
the window is the minutes of a first run. The decision and its embedding contract (exit codes, what
is printed) are in `apps/sheavly/docs/design.md`.

### Which extensions load

Today a conversation gets the extensions its caller passes. With one server per user, which
extensions a conversation gets is decided per workspace, so a user installs extensions once and
chooses which of them each folder loads. What a project asks for is read from its own `.sheavly`
folder, and an extension adds code, so a project's choice is honoured only in a trusted workspace.
The choice follows the three layers the extension settings already use: the user's global choice,
then the profile's, then the workspace's, and a stronger layer wins. A repository can add an
installed extension the user did not turn off, and can never turn off or replace one the user
chose. A project's entry from a workspace that is not trusted is ignored and reported with its
reason, never silently used. A project can only name extensions the user has already installed: a
name that is not installed is reported and skipped, and never causes a download, an install or a
prompt to install, which only the user's own `sheavly extension` commands do.

The set is fixed when a conversation starts: removing or disabling an extension while a
conversation is live changes nothing for that conversation, and takes effect in the conversations
started afterwards. A conversation records the extensions it started with, by name and version. One
the server reopens loads that recorded set again, so the tools in its history still exist, and
also picks up the extensions its workspace's choice now includes. A recorded extension that is no
longer installed is reported and the conversation reopens without it; what a reopen does with an
extension the user has since turned off is decided by the issue that builds this. A sub-agent
loads the set its parent started with, or a subset of it, never a set resolved later. The install
location and the file where a workspace chooses are decided by that issue,
[#400](https://github.com/Sheavly/harness/issues/400), which is related to
[#332](https://github.com/Sheavly/harness/issues/332), the issue that installs extensions.

### A terminal leaving and resuming

[#399](https://github.com/Sheavly/harness/issues/399) built this, except what each item below
says is not built. With a server that stays up, a conversation outlives the terminal that started
it. Detaching means leaving without closing. Closing a conversation, and the server closing every
conversation when it stops, are as they were.

- **Exiting detaches.** `/exit`, `/quit`, Ctrl+D, Ctrl+C at an idle prompt, a hangup and a
  terminate signal leave the conversation running on the server, with its tasks, processes and
  queued lines, and the terminal prints how to come back. Stopping is explicit: `/stop` stops the
  run and `/close` ends the conversation. A terminal that started its own backend still stops it
  when it leaves, since a conversation cannot outlive its backend, and piped input that simply ends
  closes its conversation. `sheavly conversations list` shows what is running, marked, among the
  stored conversations, so work the user cannot see is not invisible; which of those wait on the
  user, and a notification when one does, is not built. A conversation that fails
  or is rate-limited while detached behaves as an attached one: the run ends and the conversation
  stays live and idle, and resume shows the outcome.
- **`--resume <id>` attaches.** It attaches to the conversation when it is still live, rebuilds the
  screen from the replayed stream, including what happened while it was gone, and then follows it
  live. It makes no sound and repeats no side effect for what it replays. It reopens from the saved
  history only when the conversation is not live. The replay is read whole when the history fits the
  server's read bound, and from the last entries, with a line saying that earlier items are not
  shown, when it does not. `--resume` without an id resumes the conversation with the latest
  activity (its stored `updatedAt`, which follows its entries and changes to its title, model and
  status) in the real path of the current folder on the current profile, prints its title and id
  before it attaches, and ends with one line and exit code 1 when the folder has none.
- **Work that arrives while nobody is attached waits.** An approval request stays pending, with no
  timeout, and is shown on resume; the agent does not go on without it, and nothing answers it
  for the user. This part is built: a conversation that has had an approver (a client whose claim of
  `approvals` was accepted: a refused claim does not count) keeps its approvals pending while none
  is attached, with no timeout, and one that no approver ever attached to, such as a scripted prompt, refuses a request at once, so scripts do not
  hang. The flag lives in the live conversation's approvals and starts false again after a server
  restart, which gives up every waiting approval. The agent's question tool
  follows the same rule. A waiting conversation is never closed or evicted because it waits, so
  the retention of [#45](https://github.com/Sheavly/harness/issues/45) must exclude conversations
  with a pending approval or running tasks. Finished background tasks and sub-agent reports are
  delivered on resume in the order they happened, and lines the user queued while the conversation
  was live go on running in order; after a server restart the queue is shown as waiting and is not
  sent, as it is today.
- **There is no cap on unattended work.** A detached conversation runs as long as an attached one
  would, with the same limits and none added: headless runs are supported by default. A budget on
  turns or spend is a separate opt-in feature ([#59](https://github.com/Sheavly/harness/issues/59)).
  It means a detached agent can keep calling a paid model API for as long as it has work, and the
  user knows that before they close the terminal. Nothing limits how many conversations run
  detached, a loop that makes no progress runs until the user stops it, and conversation storage
  grows until retention ([#45](https://github.com/Sheavly/harness/issues/45)) removes finished
  ones. The list of running conversations shows what each has cost so far, from the usage it
  already reports, and resume shows the total.
- **The server can notify the user.** A terminal that is closed cannot say that a conversation
  needs the user, so the server sends a desktop notification when a detached conversation waits on
  an approval or a question, and when it finishes. It is a setting in the settings files, and its
  default and the mechanism on each system are decided by the issue that builds it,
  [#401](https://github.com/Sheavly/harness/issues/401). It may not reach the user: it needs a
  desktop session, and a server with none, or a user connected over SSH, gets nothing and logs it
  once. A conversation's title comes from a prompt or the model and can hold a secret, and a
  notification can show on a lock screen or stay in a shared history, so the text is fixed wording
  and the conversation's short id, never the title, command output or file contents.
- **A server restart is shown in the chat.** Stopping or restarting the server stops what was
  running, which cannot be recovered. Resume then reopens from the saved history, and the server
  writes a notice into that history, once and at that point, so every front end shows the same
  transcript. It says that the server restarted and lists what did not survive: the nodes closed as
  lost, by id and kind, and how many pending approvals were given up. The terminal draws it as one
  line, `server restarted: 2 nodes lost, 1 approval given up`.

### The discovery file

The file and the lock are built as library code and the backend uses them, and the protocol
version, the two token-free routes, the client's verification and the finder that reads the file,
described below, are built. `sheavly chat`, `sheavly setup`, `sheavly doctor` and
`sheavly connection` call the finder
([#392](https://github.com/Sheavly/harness/issues/392),
[#414](https://github.com/Sheavly/harness/issues/414)), and the terminal's `connectBackend` and
`npm run dev:terminal` never do.

The always-on server (`npm run serve -w @sheavly/backend` today, the service later) writes a file
that holds a format version, the server's URL, its token, a random instance id made at each start,
its process id, its own version and the protocol version it speaks. A front end finds the server
through it (see "Front ends use only the API"), so nothing is passed by hand. A backend a front end
starts for itself, as the terminal does in development, takes no lock and writes no file, so it can
never replace the real server's.

- **Where (built).** In `$XDG_RUNTIME_DIR/sheavly/<hash>` when that variable is set and the folder
  can be made private, otherwise in the home folder itself, and the file and the lock socket live in
  the same folder. `<hash>` is 12 characters of a hash of the real path of the home folder, so two
  homes under one runtime directory never share a file or a lock and a symlinked home is one
  server. There is no fallback under `/tmp`, where another user could plant the name. The runtime
  directory is private to the user and cleared at reboot, and it outlives a logout while the
  service's linger is on, so a stale file in it does not survive a reboot. The home folder is not
  cleared: a stale file or socket left there by a killed server stays until the next server
  replaces it. A home folder on a network
  drive may not enforce file modes, which is why the runtime directory is preferred. Only
  `serverRuntimeDirectory` reads the variable; `harness/no-discovery-path` fails any other source
  file that names it or the file.
- **How it is written and read (built).** Created with mode `0600` under a temporary name made
  with `O_EXCL` and renamed into place, so it is never world-readable and never half-written, and
  never written into a folder that is not the user's private one or over a folder; a stale link
  or FIFO at its name is replaced by the rename, which does not follow a link. It holds a URL that
  is `http:` or `https:` with no login in it and a token of 32 to 512 plain characters, so a valid
  file always fits the reader's 4 KB cap. A crash can leave a `0600` temporary file holding the
  token, which the next publish or removal sweeps. The reader opens it without following links,
  checks the open handle and not the path, and refuses a file that is not a regular file, is not
  owned by the current user, has any group or world permission or is over 4 KB, and a folder with
  any group or world access. If the home folder is the fallback and is not private, there is no
  lock and no file, only a warning, so the one-server guarantee does not apply there.
- **How a client finds it (built; `sheavly chat` calls it).** `findRunningServer` lists
  the folders a server of the home may have published in, without creating any
  (`serverRuntimeCandidates`): the runtime folder when the variable is set to an absolute path,
  then the home folder, and uses the first that holds a valid file of a server that is really
  there. For each folder it reads the file with the safe reader, then asks the lock
  (`probeServerLock`: connect to the lock socket, never listen, unlink or change anything):
  accepted means a server holds it, refused or missing means the process is gone (a stale file),
  and a timeout or any other error is inconclusive. A stale file or an inconclusive lock is
  recorded and the handshake is never asked, so no token is handed out on doubt. Only then is the
  handshake called. The result is `found` (with the token, only after the handshake verified),
  `version_mismatch` (no token; it says which side is older, and a later folder that verifies
  still wins) or `none`, with one reason per folder: no file, a refused file with the reader's
  reason, invalid, newer format, stale, lock inconclusive, wrong server, no handshake, or no
  answer (the handshake threw or did not settle within `timeoutMs`, 5 s unless set). No reason,
  log line or message holds the exact token string or the file's text, whatever the injected
  handshake answers or throws (a `log` that throws is ignored). An encoded copy of the token (split
  or base64) that a lying handshake returns is not detected; but every text the finder takes from
  the handshake is at most 200 characters with no control or format characters, or the answer
  counts as no handshake. `describeNone` turns a `none` into the lines a command prints. The named pipe
  branch of the probe on Windows is written and not tested. What it does not do:
  - The URL's host is not restricted. A file in the user's own private folder is the user's own
    data, and the always-on server may bind elsewhere, but the finder hands the token to a caller
    who will send it to that address: a hostname there is exposed to DNS rebinding and a remote
    host would receive later token-bearing requests. Only the user can write the file (the folder
    is owner-only).
  - When two servers of one home are both live (the runtime-directory limit below), the first
    candidate, the runtime folder, wins.
  - A plain file, a directory, a FIFO or a dangling link at the lock socket path reads as free, so
    a file there is called stale.
  - A runtime path too long for a socket makes the probe inconclusive: a server in that state runs
    without a lock and is not found. There is nothing to do about it yet but a shorter home path.
  - A server whose process is stopped (SIGSTOP) still accepts into its backlog, so the lock reads
    held and the handshake then times out after 5 s: the result is `none` with no answer, and no
    token was sent.
  - A graceful stop leaves empty `sheavly/<hash>` folders in the runtime directory, with no files.
  - The worst case of a call with two candidates is about 2 × (1 s probe + 5 s handshake) = 12 s,
    shortened by `timeoutMs`.
  - The server is proven once, when it is found. A caller that keeps the token, as `sheavly chat`
    does, sends it to the same address afterwards, so if that server dies whatever takes its
    port next gets the later requests, a stream's reconnects included; the same holds for
    `BACKEND_URL` ([#461](https://github.com/Sheavly/harness/issues/461)).
  - On Windows nothing checks the file's owner or access (the reader skips them there) and any
    local user can create the lock's pipe. In a Sheavly home others can write to, someone else's
    file and pipe would pass, and their server's handshake would verify for their own token: a
    front end would send them its prompts and `--trust`, though not the user's token. The default
    home, under the user's profile, is private ([#462](https://github.com/Sheavly/harness/issues/462)).
- **One server (built).** A backend that is always on takes its home's lock once its settings are
  checked and before it listens, prints or writes anything, so a second server for the same home
  refuses to start: it prints the first one's process id, version and address (never its token)
  and exits with status 1, having listened for no requests, written no file and printed no token;
  it changed nothing but its own lock probe, a socket made briefly in the runtime folder. It
  prints the first one's details only once that server has published its file: two servers that
  start at the same moment can see the lock held before the file exists, and the loser then prints
  `A Sheavly server holds the lock at <path>; its discovery file could not be read (it has not
written one yet)`, still with status 1 and nothing on stdout. A server writes the discovery file
  only while holding the lock, once it listens,
  and the file holds the port it really listens on, which is not 4310 when that was taken (a notice
  line says so, and a front end finds the server through the file, not a fixed port); a wildcard host, in any
  spelling the URL parser knows (`0.0.0.0`, `0`, `::`, `::0`, `::ffff:0.0.0.0`), is published as
  `127.0.0.1`. Everything that can fail on a setting is checked before the lock is taken, so a bad
  `MODEL_RETRIES` leaves nothing behind. When the server stops it removes the file first, so
  clients stop finding it, closes its conversations, and frees the lock last, so a successor cannot
  start while they close. A SIGINT, SIGTERM or SIGHUP while it is still starting removes the file
  if it was written and frees the lock, then exits (130, 143, 129) without listening, writing or
  printing anything more; a signal before any of the
  server's code runs cannot be handled by anyone. A second signal while it is stopping exits at
  once and leaves the file and the socket for the next start to replace.
  The limit: the lock and the file live in `$XDG_RUNTIME_DIR/sheavly/<hash>` when that is usable
  and in the home otherwise, so two servers started for the same home with a different
  `XDG_RUNTIME_DIR` (one set and one unset, or two values) do not see each other's lock. One
  server per home holds for processes that see the same runtime directory. A systemd service and
  an SSH shell can differ, so the service's setup should set the same variable.
  A server that exits with its parent (a terminal's own backend) or has `SERVER_DISCOVERY=false`
  builds no presence at all: no lock, no folder and no file, even while another server runs. A
  problem with the lock or its folder is a warning and the server runs without them.
- **How the lock works (built).** Node has no lock call of its own, so the lock is a listening
  unix socket in the runtime folder (a named pipe on Windows, written and not tested). The server
  listens under a temporary name and is published at the lock path with an atomic hard link, so
  the lock path never names a socket that is not yet listening and a taker never overwrites an
  existing name. The socket is `0600` and the folders it lives in are `0700` whatever the umask. A
  second server connects first, and a connection means a live server holds it. A socket that
  refuses the probe and is at least 250 ms old belongs to a holder that crashed: it is replaced
  under a short-lived guard file that carries its owner's nonce, which is treated as abandoned
  after 2 s, with a re-check that it is still the same socket, so servers starting together do not
  remove each other's live socket (measured: 150 rounds of four racing from a stale socket and an
  abandoned guard gave one winner each round). The lock never removes a socket it did not judge
  stale and never removes anything that is not a socket owned by the user, and a server that
  releases removes the lock path only if it is still the socket it published, so a successor is
  never affected. A socket that a foreign program leaves bound but never listening for more than
  250 ms looks stale and is replaced. A guard or breaker file that is not a regular file makes the
  attempt unusable at once and is left as it is. The guarantee assumes the process that holds the
  guard is not paused for longer than the 2 s limit in the few system calls between its last check
  and removing the stale socket: that gap cannot be closed, only made small. A filesystem that
  refuses hard links makes the lock unusable, which is a warning, not a failure to start. A
  process id alone is never enough, since ids are reused. A killed server leaves the file and the
  socket for the next server to replace, and the next server also removes the temporary sockets of
  processes that no longer run.
- **Verifying the server (built).** A client does not send the token to whatever answers at the
  URL, except to a process that relays the handshake to the real server (see the boundary below),
  and an instance id that anyone can fetch would not stop a process that took over a stale port
  from repeating it. Instead the client sends a fresh random nonce to the handshake route and the
  server answers with an HMAC, under the token, of the nonce, the instance id and the protocol
  version, plus the protocol version. The client computes the same value and compares it; the
  token is used only for that and is not sent, so a server that does not hold the token cannot
  pass, and the answer reveals neither the token nor the instance id. The client checks the proof
  first: only a server that passed is believed about versions, and a protocol version the client
  cannot speak then says which side is older. Only `verified` and `version_mismatch` come from a
  server that proved it, so only they may lead to sending the token. `no_handshake` (the route
  answered `404` or `401`: a server without the route, or something that is not Sheavly) and
  `wrong_server` never do, and `no_handshake` is not a verdict that the server is Sheavly: nginx
  or another app answers `404` too, and an impostor can choose to. The client reads at most 4 KB
  of a public answer, never follows a redirect on a public route and gives up on a silent server
  after 5 s, so whatever sits on a stale port cannot make it buffer without limit, judge another
  host or wait forever. The client gets the instance id from the discovery file, which the
  server writes, and the finder passes it to the check; `sheavly chat` is the first front end that
  calls the finder.
- **Two routes need no token (built).** A health route, which returns only whether the server is up,
  its server version and its protocol version, and the handshake route above. Both are marked
  `public` in the contract, and the backend's token check skips the routes the contract marks that
  way (`routeNamesByAccess`), so no list in the backend names them; neither returns a path, a
  process id or anything about a conversation. The server cuts a request that takes more than 30 s
  to arrive or more than 10 s to send its headers, since these routes read a body with no token.
- **The address (built).** The server listens on its usual default port (4310) when it is free
  and falls back to a free one when it is not, and the file always holds the address it actually
  uses. A port asked for with `SERVER_PORT` is strict: when it is taken, the server fails and
  leaves no lock and no file. `SERVER_PORT=0` picks a free one.
- **The URL is a full URL, not a port**, so another transport can be added later without changing
  the format.

### The boundary

The server listens on loopback and every route needs a token, as the backend does today. That is
built and stays, with one built exception: the health and handshake routes above.

What another local user can do with the port alone: connect and hold connections open. Every
other route, including an unknown one, answers `401` with the same body, so they learn nothing
else; from the health route they learn that Sheavly runs and which versions. They cannot call any
other route without the token, which is compared in constant time. On a machine shared by several
users that is weaker than it could be, because file
permissions would stop a connection and only the token stops it here. The handshake stops a process
that took over a stale port, which cannot answer it, but not one that sits in front of a live server
and relays the challenge and the answer, which then receives the token. A unix socket in the user's
runtime directory would use permissions instead, and the discovery file allows it. It is not part
of this work and has no issue yet; it is recorded here as a known weakness, not as something
solved.

What a web page can do: reach the port, but not read the token and not send an `Authorization`
header without a cross-origin preflight. The server checks the `Host` and the `Origin` of every
request first, before the public routes and the token (`createApiApp`, `request-origin.utils.ts`),
and answers `403 forbidden` with a fixed message to a request that fails either. So DNS rebinding,
a page whose name is made to resolve to the loopback address and which sends its own name as
`Host`, reaches nothing, the two public routes included. The names a request may use are
`localhost`, `127.0.0.1` and `[::1]`, the name the server is bound to, and `SERVER_ALLOWED_HOSTS`
(never `0.0.0.0`, which a page can reach a server through); the origins are `SERVER_ALLOWED_ORIGINS`
(none by default), and listing one only lifts the refusal: the server sends no CORS headers, so a
listed page still cannot read an answer or send the token. Only the name is compared, never the
port, because a port forwarded over SSH carries the port it forwards. The token stays the defence for everything else: this check keeps a
web page out, and does nothing about another process on the machine, which sends its own `Host`.

A server reachable from other machines is planned, but not for a while. Until then a terminal on
another machine can use `BACKEND_URL` and `BACKEND_TOKEN`, which it already accepts, with a port
forwarded over SSH to the server's loopback address (a `Host` of `localhost` or `127.0.0.1`, which
the check allows). A client that reaches the server by another name, such as `BACKEND_URL` set to
the machine's name, is refused until the server lists that name in `SERVER_ALLOWED_HOSTS`. The
routes that set up credentials and trust keep working over the forward, because the server's check
looks at the address it is bound to and not at the client.

### Trust

What trust means does not change. `--trust` and the trust store behave as they do today, and trust
given from one terminal applies to every front end from then on.

Two things follow from sharing one server. Trust is recorded per folder, and any front end that
holds the token can grant it, with no consent of its own. And `--trust` on the server records trust
for every folder with hooks or settings under `.sheavly/` that any conversation opens, for as long
as the trust store keeps the record, which is until that folder's `.sheavly/` changes: a server
started with it trusts a repository the moment someone opens a conversation in it, and the trust
stays after the flag is gone. It is not for the service, and the service command will refuse it.
A terminal that connects to a backend that is already running (`BACKEND_URL`) sends its `--trust`
to the trust route for its own folder before its conversation starts, and opens the conversation
in that same folder (it does not leave the choice to the backend's own default), which gives the
user the same result as a backend it started itself; before that, the flag was dropped in that
case. With `--resume` the folder is trusted but the resumed conversation runs in its saved
folder, so "what is trusted is what runs" holds for new conversations only. A backend the
terminal started is not sent it again. A refused request is reported with the folder named and
never the token, cut to its first line and 200 characters (hidden entirely when it echoes any 8
characters of the token), and a backend that
does not answer within 10 s fails the start. The one exception is the demo, which names no
folder: when the backend refuses its folder as a workspace (the home folder, say), the demo says
so and runs in the backend's own folder, untrusted, as it did before `--trust` reached a running
backend.

Two more follow from a conversation that outlives its terminal. A detached conversation keeps the
permissions it had: commands the user allowed always, or allowed everything in that folder, keep
running with nobody watching, on a server that lives for months, and only a request that is not
already allowed waits. The terminal warns when it detaches from a conversation that allows
everything, and the list of running conversations shows which wait on the user. And any holder of
the token can read any conversation's channels, which carry command output and file contents the
user saw, and attach to it. One token is one user, and sharing a token is not supported. A second
terminal attached to the same conversation is allowed: the first answer to an approval counts, and
a later one is refused.

### The service

On Linux the server is installed as a systemd user unit that restarts on failure, writes its
log to the journal and keeps running after the user logs out. Reason: the server runs as the
user, with the user's keys, so it is a user unit and not a system one. macOS (a launch agent) and
Windows (a task that starts at logon) follow and are not part of the first release. A command,
`sheavly service` (built: `install`, `uninstall`, `start`, `stop`, `restart`, `status` and
`logs`; [#393](https://github.com/Sheavly/harness/issues/393)), installs, starts, stops and removes
it. `install` says what it will do and asks first, and it refuses off Linux, with no systemd user
manager, from source (the unit runs the built `dist/cli.js`, so it runs whatever that file holds
at every start, and an agent that edits a checkout's `dist/` changes what runs after a restart)
and with `--trust`: a server-wide `--trust` would trust every folder with hooks or settings that
any conversation opens, so a folder is trusted from the chat. The unit carries the installing
shell's `PATH` and `SHEAVLY_HOME`, so the commands an agent runs find the user's tools: `install`
prints both, and refuses a `PATH` that is empty or has an empty or relative entry, because they
go to a server that is always on; an absolute entry such as a project's `node_modules/.bin` that
`npm run` put there is not refused, so read the printed `PATH` before agreeing. Installing again
refreshes them, and does not restart a running
service; a node moved by a version manager needs `install` again. `--yes` skips the question and
is the same for a person and for an agent's own shell: the question is the only guard against an
agent that installs the service, which it could also do by writing a unit by hand. A server that
cannot start (another one holds the home's lock, or a setting is wrong) exits 1, and the unit's
start limit stops the retries after five failures in five minutes, and `start` or `restart` clears
that before trying again. `uninstall` removes the unit and the token file, only once systemd says
the service is `inactive` or `failed` (anything else, a stop that is slow included, removes
nothing), and leaves the user's data and linger on.

The service is not a terminal, so the token is never written to the journal. The server prints a
token it made only to a terminal; `sheavly service install` makes the token once and stores it in
`service.env` in the Sheavly home, mode 0600, which the unit reads with `EnvironmentFile`, not as
a line of the unit file, where `systemctl show` would print it. The discovery file carries the
same token. Mode 0600 keeps other users from reading it; it does not keep the user's own
processes from it, so a command an agent runs as the user can read `service.env`, the discovery
file and the server's environment (the agent's commands run with `SERVER_TOKEN` removed from their
own environment, which is not the same). The token also
lives much longer than it does today, where it ends with the terminal, and a leaked copy is
persistent command execution as the user. There is no way yet to rotate it or revoke a copy short of
restarting the server, which is a known gap.

`install` turns on linger (`loginctl enable-linger`), which starts the user's manager at boot and
keeps it after the last logout, so the server runs when the user is logged out. Linger also keeps
the user's runtime directory (`$XDG_RUNTIME_DIR`) alive while the service runs. That directory is
cleared when the user's manager stops, so the discovery file in it is cleared at reboot and the
server writes it again when it starts (see "The discovery file"). The service gets
`XDG_RUNTIME_DIR` from the user's manager, so it publishes in the same folder a terminal's
`sheavly chat` reads; where there is no usable runtime directory the server falls back to the home
folder, or runs with a warning and without a lock or a file when that is not private either. The
server also wants the user's session bus for the desktop notifications of
[#401](https://github.com/Sheavly/harness/issues/401), which are not built: what the service does
when the bus is missing is decided there. `install` checks none of this: it checks that systemd
user services are available, and `status` shows whether linger is on.

### Platforms

Node 24 and up, which the repository already requires. Linux is the first supported system and the
only one tested for the first release. This is a decision of this page.

### Updating

`sheavly update` finds a new release in the npm registry, by reading the dist-tags of the
`sheavly` package: `latest`, and `next` for the prereleases the release workflow plans to publish
([#396](https://github.com/Sheavly/harness/issues/396)). Nothing of this is built:
[#474](https://github.com/Sheavly/harness/issues/474) builds the command, and has to meet what
follows.

Reason: the registry is where `sheavly` is published, so the update asks the one source that holds
the release, and installs from it. A GitHub release feed was not chosen: it is a second source
that can differ from what npm serves. A feed file hosted by the project was not chosen either:
it is one more thing to publish and keep in step.

**The request.** One HTTPS request to the fixed host `registry.npmjs.org` for the package's
dist-tags, made by the project's own client and not by the npm command, so it does not read the
user's `.npmrc` or registry setting and sends none of the npm command's headers. The package name
is a constant in the code: neither a setting nor the registry's answer can change it. Certificate
checks are never switched off (`NODE_TLS_REJECT_UNAUTHORIZED=0` is refused), a redirect is not
followed, and the answer is capped in size and in time. The URL and headers carry no installed
version and nothing about the machine or the user, and the user agent is generic; what any HTTPS
request shows, the address it comes from, cannot be avoided. Whether the environment's proxy and
extra certificate authorities are honoured is decided in the build and written there.
The update is not enabled until the name `sheavly` is reserved and owned (the first release, made
by hand: see Publishing): it is unscoped, and a stranger's package under it would be found.

**Which version counts.** The tag's version is parsed as strict semver and only its canonical form
is ever shown or used: the string from the registry never reaches a shell, a URL, a log or the
terminal as it came. Only a version strictly greater than the installed one counts, build
metadata ignored. A version that is not valid semver, too long or not newer changes nothing, and
nothing the registry returns is run. `latest` is the default, and a prerelease under it is ignored.
With prereleases asked for, `next` counts too, and the highest version that qualifies wins; a user
on a prerelease is also offered a newer `latest`, since `1.0.0-next.3` is older than `1.0.0`.
Asking for prereleases is a user-level setting like the one that enables the update.

**Trust.** The update trusts the registry no more than a hand-typed `npm install -g` does: someone
who holds a maintainer's publish rights could move `latest`. What stands against that is planned:
two-factor authentication and trusted publishing with provenance (see Publishing), the user
confirming the exact version before anything installs, and nothing updating by itself. `npm`
does not verify provenance when it installs, so whether the update does (`npm audit signatures`)
is decided in the build.

**Off until enabled.** It is a network call, so it is off unless the user turns it on, with a
setting read only from a user-level file (the global settings file, where the backend's own settings
are too), never from a workspace's files or the environment of a project. Until then `sheavly update` makes no request: it says that updating is not enabled and
how to enable it, and ends. No other command asks the registry: `chat`, `doctor` and the server
never do. Which file it is, is decided in the build.

**Installing and restarting.** `sheavly update` restarts the server, which stops the conversations
that are running, so it refuses, or asks first, when work is running or a conversation waits on
the user, unless the user tells it to go on, and the restart is shown in the chat history of each
conversation it stopped. It installs the exact version it showed and the user confirmed, never a
tag, with an argument list and no shell, with install scripts of the dependencies turned off. It
installs from the same fixed registry as the lookup, from a neutral folder, so neither the user's
nor a workspace's `.npmrc` sends the install elsewhere, and it compares what was fetched with
the integrity the lookup gave for that version. It never escalates: when the global folder is not
writable it prints the command for the user to run. An unattended run needs the version named in
the command; a flag that says to go on never installs a version the user has not seen. The
packages have no install script of their own, and a check on the packed packages is planned to
keep it so (see Publishing); it has to exist before the install step ships. How it restarts is
decided with the service ([#393](https://github.com/Sheavly/harness/issues/393)).

A version of the terminal and a version of the server that cannot speak to each other say which
is older and what to do: the check that finds it is built (the protocol version is semver, and
the client's verification reports it), and the terminal will show it.

### Privacy and support

Sheavly collects and sends no telemetry. What leaves the machine is what the user asked for:
requests to the model providers they configured, and the agent's own web tools, which contact the
search backends and the sites the agent is told to read and can be turned off (`WEB_SEARCH` and
`WEB_FETCH`). The update check is opt-in: `sheavly update` makes no request until the user enables
it, and nothing else asks the registry whether there is a release. Until 1.0 only the latest
release of each package is supported, and fixes go there.
A `SECURITY.md` that says where to report a vulnerability privately and which versions get fixes
comes first of the repository's policy files, with a contribution guide and a code of conduct; no
sign-off or contributor agreement is required, and the license is the grant. None of these files
exists yet; [#402](https://github.com/Sheavly/harness/issues/402) adds them.

### Front ends use only the API

A front end talks to the server and to nothing else. It reads no harness data under the home folder
(conversations, profiles, keys, trust, settings) and no file of a workspace. Reason: a remote
server is planned. A front end that reads the home or a project from disk cannot work against a
server on another machine, and it depends on file formats the harness does not promise to any
other program. This is a decision of this page; the rule is written down, and what enforces it is
below.

- **The one exception is finding the server.** A front end reads the discovery file only through
  `findRunningServer` (`@sheavly/storage`; the client's `verifyServer` proves the handshake, see
  "The discovery file"), or by running `sheavly connection --json`
  ([#414](https://github.com/Sheavly/harness/issues/414)), which prints the connection of the running
  server as one line of JSON and so spares a front end in another repository the safe read of the
  file and the home folder. The line holds the token, so it is a secret: the command refuses to
  write it to a terminal, and a front end that runs it keeps its output out of logs. It is the
  verified server's, unless `BACKEND_URL` and `BACKEND_TOKEN` are set, which it then prints as they
  are, marked as coming from the environment. Both are built
  ([#390](https://github.com/Sheavly/harness/issues/390),
  [#405](https://github.com/Sheavly/harness/issues/405)). A front end reads no other file of the
  home.
- **A conversation's workspace is a path on the server's machine.** A front end takes folders from
  the server (the routes that list what is stored and what is trusted, such as
  `QUERY /stored-conversations` and `QUERY /trusted-workspaces`, and a conversation's own
  details) and does not assume that a path it can name exists on its own filesystem. Today the
  terminal and the server share a machine, so the terminal sends its own current folder as the
  workspace; that stays true only while they do.
- **Files and git over the API are future work.** A front end that shows a project's files or its
  changes needs the server to serve them. No issue yet.
- **Stored files are private to the harness and are not an interface.** Their formats may change
  between releases, with a migration (see "Stored data"), and no other program may read them.
- **`sheavly setup`, `doctor` and `service` are not front ends of the API.** They are the
  harness's own commands that manage the home and the install. `setup` sends a key only to a server
  that proved it holds the token (the one it found, or the short-lived one it starts when none
  runs), through the server's credential route, and reads no file of the home itself. `doctor`
  reads the discovery file through the finder, the home folder's owner and mode, and the config and
  profile files with the storage stores, because it has to report on a home when no server runs;
  it prints a profile's id and the path of a file it finds damaged, and never a key, a token or the
  content of a file. `service install` and `uninstall` write and remove the service's own
  `service.env` in the home, and `sheavly version` reads the package's own version.
- **Replay is an allowed exception for developers.** `npm run replay` (`apps/terminal`) reads the
  files of a stored conversation without a server
  ([#280](https://github.com/Sheavly/harness/issues/280)). It is a tool of this repository and not
  part of the `sheavly` command; nothing outside this repository may rely on it or on the formats
  it reads. It stays on whatever format the harness stores, and is updated with it: it reads a
  conversation's channels (the tree and each node's log, in the order they were written), and,
  for a conversation never reopened since the channel layout, its old stream, a deprecated
  fallback that goes with the old stream types. The lint rule that
  keeps the apps off the stored files (`harness/no-stored-data-access`, below) names it as an
  exception, with a `files:` override that gives its reason. The terminal's workbook, also a
  developer tool, keeps its own recorded runs and is not a front end either; it is an exception
  the same way.
- **The agent reads past conversations through the API.**
  [#199](https://github.com/Sheavly/harness/issues/199) would describe the stored format to the
  agent so that it reads old conversations with its file tools. That conflicts with the rule that
  stored files are private. The agent reads a past conversation through the API
  ([#451](https://github.com/Sheavly/harness/issues/451)), and #199 is rewritten around it.
- **What enforces it.** Inside this repository the lint rule `harness/no-stored-data-access`
  ([#452](https://github.com/Sheavly/harness/issues/452)) keeps the source of `apps/*` and
  `extensions/*` off the stored files. It refuses, by default, every import of a module of
  `@sheavly/storage` except the finder (`server-finder/`; the server's own modules are
  `harness/server-through-finder`'s), and a string, template piece or identifier that names the home
  variable or a stored file (`index.json`, `history.jsonl`, `stream.jsonl`). A module added to
  storage is refused until it is allowed on purpose. The backend, which owns the data, is exempt
  through `sheavly.storedData: "owner"` in its manifest; tests and `packages/*` are not covered.
  The exceptions are `files:` overrides, each with its reason in the app's own `eslint.config.js`
  and listed in `workspace-coverage.test.js`, which fails an override that is not listed: replay
  and the workbook (`apps/terminal`), `doctor` and `service` (`apps/sheavly`), and the finder's
  caller in the launcher, which passes it the home path. `require`, a name built from pieces,
  access through another package and the other limits in `packages/eslint-config/docs/rules.md`
  are left to review. Lint cannot police other repositories: the tmux client
  ([Sheavly/tmux-cli#1](https://github.com/Sheavly/tmux-cli/issues/1)) and any other front end are
  bound by this written rule only.

What is true today: the terminal reads no harness data from disk, apart from its replay and
workbook tools, and lint holds it to that; the discovery file is read by the `sheavly` launcher
(`chat`, `doctor` and `connection`) through the finder, which hands the terminal its connection. `apps/vscode` holds only
a README, and there is no web app. Nothing stops a program outside this repository from reading
the home; this rule says it must not.

### Stored data

Every stored format will carry a version and be migrated when a newer release starts. Until 1.0 a
format may change, always with a migration that keeps the original until the new form is written.
A migration keeps the original's file modes, puts no stored content in a log, an announcement or an
error message (an error carries channel names, which are node ids, and paths), and writes to a
temporary file that is renamed into place. Data written by a newer release than the one running is refused and left
untouched, so an older release never rewrites it.

The agent channels of a conversation are one such format. A channel this release begins carries
`format` on its `opened` entry (the item form: one entry for each completed item, in place of the
loop events the items replace). A release that does not know a channel's `format` refuses to read it
(a subscription serves it as `failed`): when a reopened conversation has a channel with no `closed`
entry, the reopen's repair that closes it as lost does not close one of an unknown form, and the
host says how many it left. Conversations stored before have agent channels with no `format`, in
the earlier form: they are migrated to the item form when this release first reopens them, before
the reopen's repair of lost channels (`ConversationStore.migrateChannels`; see the
[storage design](../packages/storage/docs/design.md#channel-logs) and the
[migration](../packages/runtime/docs/migration.md)). Every new log is written first; then the
logs are replaced one channel at a time. It is not all or none: a failure after the first move
leaves a mixed state, some channels in the earlier form and some in the new one, and both are read.
The marker it leaves makes the next reopen finish the job from the originals. The originals are
kept in `channels.before-items/` and are lost only if that folder or the marker is deleted by hand.
Only a marker that is a regular file of a bounded size listing valid node ids is trusted. A storage
failure, or any other error of the migration, does not stop the reopen: the host announces it on
the conversation's feed, with a fixed sentence, and serves the channels as they were. A damaged
channel holds back the channels linked to it, in both directions (its parent, its siblings and
their descendants as well as its own descendants: the channels under one root of a parent/child
tree): they all stay in the earlier form, which the readers serve as it is, while other trees of
the conversation migrate; held channels that read fine are read again at every open. What the
migration could not do is kept with the conversation (`channels.unreadable.json`): the agent
channels it could not read, each with its size and modification time, and the failure of the
whole migration, with the stats of the channels, only when retrying cannot cure it (a log that
breaks the append rule, an unexpected error that is a bug). A failure that can pass (a quota, a
full or failing disk) is not kept: the next open tries again, as it always did, and says so. An
open that finds a channel as it was does not read it again, and one that finds a kept failure with
every channel as it was does not try again; a channel that changed is read again, and a kept
failure is tried again when one does. The feed says it when it is found or changes, and the next
opens that only skip it say nothing there. The host
also tells the app (`onStoredChannelsProblem`), which the backend writes to the conversation's
`log.jsonl` as a warning (`conversation.stored_channels_problem`) with the kind, the channel ids
(at most a few) and the count, never a message, a path or stored text.
Replay and the stored-conversation listing do not migrate. Replay reads a conversation's
channels, in whichever form each agent's channel has, and refuses one with no `channels/` yet,
with one line on stderr that says to run `sheavly conversations migrate` and a non-zero exit.

A reopen restores a conversation that has channels from its tree and agent channels, its histories
and its index, and does not read `stream.jsonl`: a conversation this release makes has no `stream.jsonl`, and
one an earlier release left keeps its own, which nothing writes to (so a stream with a gap or a
retired line no longer fails a prompt). The tree's agent nodes carry the session id of the session they run as (a
sub-agent's history is `agents/<session>.history.jsonl`), and a `session_released` entry on the tree
says which sessions were released. A conversation whose channels were written before the id (its
agent nodes carry none) reopens with its main agent under a new id and its sub-agents as lost: not
sessions of the reopened conversation, with no report owed. To bring one up to date, remove its
`channels/` folder and run `sheavly conversations migrate` again; the migration builds the channels,
with ids, from the stream, and never changes an original. To check a conversation before relying on
this, compare the two restores on a copy of it: `apps/backend/src/compare-restores.ts` (its header
has the command); it prints `equal` or `different`, the fields that differ and counts, never what a
conversation says.

A conversation stored before the channel layout at all (a `stream.jsonl`, a `history.jsonl` or the
oldest form's `history.json`, `agents/` and `outputs/`, and no `channels/`) is given its channels
when this release first reopens it, so `--resume` draws its transcript. The host builds the tree
and each node's channel from the stream and the user messages, and creates them whole
(`ConversationStore.createChannels`) before the reopen reads any channel; the reopen then goes on
from them with a new main agent. The originals stay in place and are never modified. What the
migrated conversation lacks is what the stream never held: no usage history (the usage channel
starts at the reopen), no approvals, a prompt's text only where it is known for certain, and no
`run_started` for a sub-agent's runs. The first open of a long conversation can take minutes, as
the stream is read once for each agent: seconds for everything under about 40 MB, and about 5 to
10 minutes for a stream of 300 to 500 MB with 175 to 200 sessions. The backend logs when it begins
(`conversation.migrating_pre_channel`) and when it is done, with counts and the time taken
(`conversation.pre_channel_migrated`). A client that waits on the reopen call for more than five
minutes may give up (Node's `fetch` waits that long for the response's headers); the backend
goes on, and reopening again joins the work or finds the conversation open. A conversation that
could not be migrated (the builders refused it, the disk was full, anything else) reopens as it was
stored, with its history and no transcript, and says so once on its feed with a fixed sentence
and a reason from a closed list; the backend logs it as a warning
(`conversation.stored_channels_problem`, code `pre_channel_failed`) with the reason and counts,
never a message, a path or stored text. A conversation that had no channel is not tried again: the
reopen that failed writes channels of its own, so a later open finds channels and leaves the
conversation alone, and its transcript stays empty unless its `channels/` folder is removed, which
makes the next open migrate it again (the sentence says so). One that had agent channels and no
tree is decided from the listing at every open, so a failure that left no tree is tried again, and
a reopen that went on from the stream writes a tree of its own. This differs from the migration of the earlier-form
agent channels below, which retries a transient failure because its conversation already has
channels that it can leave in the earlier form; this one cannot, because the failed reopen itself
writes channels.

A home can hold thousands of conversations stored before the channel layout, and replay keeps a
deprecated fallback to the old stream for the ones never reopened, so they can be migrated on
purpose, all at once, without reopening: `sheavly conversations migrate` (see the
[sheavly README](../apps/sheavly/README.md)), which calls `POST
/stored-conversations/{id}/migrate` for each. Reopening and closing would not do: closing moves a
conversation's `updatedAt` to now, which `--resume` and `list` order by, and a reopen also
appends to the history and adds a main agent. The migrate route does only what the first step of
a reopen does: it adds `channels/` and changes no other file and not the index. It differs from
the reopen in one way: a migration that fails leaves the conversation without channels, so the
next migrate or reopen tries again, where a failed reopen writes channels of its own and is not
tried again. The first migration of a very long conversation takes minutes, longer than the five
minutes Node's `fetch` waits for the response's headers; the server goes on, and the client
(`migrateStored` in `@sheavly/client`) sends the call again, which joins the running migration,
until its deadline of 30 minutes. `GET /stored-conversations/{id}/migrate` says how far one is:
planning (no total) and then the channels written of the channels there are.

Known limits of the channel migration:

- An open waits for the migration to finish; there is no timeout. It waits for one migration, once
  per conversation. An unreadable channel, and a failure that retrying cannot cure, are recorded
  and not tried again while no channel changes; a quota or an I/O failure is not recorded and is
  tried at every open. That is a known cost: a failure that retrying can cure (`quota`, `failed`,
  an I/O error) is not recorded, so a conversation whose migrated channel is over the channel size
  limit repeats both passes at every open, as it did before the record existed.
- The record carries the revision of the migration that wrote it. A release that changes how a
  channel is read or migrated bumps it, so what an earlier release found unreadable is read again
  even though no channel changed.
- A channel that cannot be read (or one below it in the `spawnedAt` chain) stays in the earlier
  form; the host says how many, when it is found. A recorded failure does too. Both are recorded
  with the size and modification time of the logs, so only a changed channel is read in full again.
  A record that matches a channel's size and modification time makes the migration skip reading
  it, so an outside repair that keeps both leaves the channel unmigrated until it changes: the
  record can only make the migration read less, never replace more. The record is a hint: one that
  is missing, damaged or cannot be written costs a read, and a channel written after it was
  recorded (the repair of lost channels that follows a failed migration may write one) is read once
  more. A record with more channels than a marker may name is not kept.
- A failure and the channels not read are in the conversation's log (`conversation.stored_channels_problem`),
  with ids and counts only.
- A cut-off last line left by a stopped server is trimmed only by the repair that runs after the
  migration, so a channel with one is migrated at the next open.
- The originals double the disk use of the migrated channels, for as long as the conversation exists.

### Publishing

Publishing runs code as the user on every machine that installs it, so the release is part of the
security of the product. The first public release is on hold, and these steps wait with it. None of
the steps below is built; they are what
[#396](https://github.com/Sheavly/harness/issues/396) and [#82](https://github.com/Sheavly/harness/issues/82)
implement.

- **Accounts.** Two-factor authentication on the npm organization and on every maintainer, with
  recovery codes kept, and a second owner so the organization is not lost with one account.
- **No long-lived token.** After a package's first release, it will be published from the release
  workflow with npm trusted publishing, so no npm token is stored, and the package's publishing
  access will refuse tokens. Trusted publishing is configured on an existing package, so the first
  release of each package is made once by hand with two-factor authentication. The workflow needs
  permission to request an identity token, a current npm and Node, and a public repository for
  provenance, and the trusted-publisher entry names the protected environment that requires approval.
- **No install scripts.** No package has an `install` or `postinstall` script today; the only script
  that runs on packing, `prepack`, runs on the maintainer's machine. A check on the packed packages
  will keep it so.
- **Look-alike names** outside the scope cannot be prevented, so the guide will tell users to
  install `sheavly` and the `@sheavly` packages and no others.

## Left open

- The boundary becoming a unix socket, and a named pipe on Windows. No issue yet.
- How `sheavly update` restarts the server, which user-level file holds its enabling and
  prerelease settings, whether it honours the environment's proxy and extra certificate
  authorities, and whether it verifies provenance:
  [#393](https://github.com/Sheavly/harness/issues/393) and
  [#474](https://github.com/Sheavly/harness/issues/474).
- Whether a Windows service is needed instead of a logon task:
  [#395](https://github.com/Sheavly/harness/issues/395).
- Rotating and revoking the token. No issue yet.
- Serving a workspace's files and git state over the API, so a front end on another machine needs
  no filesystem of its own. No issue yet.
- A server that other machines can reach: planned, not for a while.
- A hosted marketplace for extensions: not planned.
- Whether the first public release keeps the extension contract at `0.x` and unstable, or waits for
  [#107](https://github.com/Sheavly/harness/issues/107), decided when the release is no longer on
  hold.
