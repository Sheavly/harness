# sheavly

The sheavly command line: the one command of the whole product, which runs the server and the
terminal. It holds the command line and nothing else: the server is the backend's `runServer`
and the chat the terminal's `runTerminalChat`, started in this process. It is the one workspace
the layout lets depend on apps (`sheavly.launcher`), and nothing depends on it.

```bash
npm run sheavly -- --version        # from the checkout, from source
npm run sheavly -- --help           # lists the commands that exist
npm run sheavly -- serve            # the server in the foreground, as `npm run serve`
npm run sheavly -- service install  # the server as a systemd user service (Linux; needs a build)
npm run sheavly -- setup            # your first profile, model and key; starts a server for itself if none runs
npm run sheavly -- chat             # the terminal chat, on the server `serve` runs
npm run sheavly -- connection --json | jq .url  # the server's connection, as JSON, for another front end
npm run sheavly -- conversations list           # your conversations, newest first; what still runs is marked
npm run sheavly -- conversations resume a1b2    # the chat on one of them, by the start of its id
npm run sheavly -- doctor           # what is installed, what runs and what is wrong
npm run sheavly -- web              # the web UI of your running server, in the browser (needs a build of it)
node apps/sheavly/dist/cli.js chat  # after `npm run build`
```

`chat` finds your running server through the discovery file, proves it with its handshake before
it sends the token, and never starts one: run `sheavly serve` in another terminal first, or name a
server with `BACKEND_URL` and `BACKEND_TOKEN` ([design](docs/design.md#the-commands)). `setup` is
the one command that may start a server: with none running and a terminal to ask in, it runs a
short-lived one on loopback for the wizard and stops it afterwards, so a first run, or a pane of
another front end, needs no second terminal; a chat still needs `sheavly serve` or
`sheavly service install` afterwards.
Leaving a chat (`/exit`, Ctrl+D, Ctrl+C, closing the window) detaches: the conversation keeps
going on the server, `sheavly chat --resume <id>` comes back to it (`sheavly chat --resume` with no id, to the latest
one of the current folder), and `/stop` and `/close` stop
a run and end the conversation
([the terminal's chat](../terminal/docs/chat.md#leaving-the-chat)).
`connection --json` prints that server's token, so its output is a secret and it refuses to write
to a terminal: pipe it to the program that reads it. That program should run
`node apps/sheavly/dist/cli.js connection --json`, since `npm run` may print its own banner
first.

| Command                   | What it does                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------- |
| `--version`               | Prints the version of this package                                                                   |
| `--help`                  | Lists the commands; `sheavly <command> --help` says what one takes                                   |
| `serve [options]`         | Runs the backend in the foreground with the environment's settings and `--trust`                     |
| `chat [options]`          | Opens the terminal chat on your running server, or the one `BACKEND_URL` names                       |
| `connection --json`       | Prints your running server's connection as JSON, token included, to a pipe (a secret)                |
| `conversations <command>` | Lists, renames, resumes, deletes, migrates your conversations: list, rename, resume, delete, migrate |
| `service <action>`        | Runs the server as a systemd user service: install, uninstall, start, stop, restart, status, logs    |
| `setup`                   | Runs the guided setup (profile, model, key) on your server, or one it starts and stops itself        |
| `doctor`                  | Reports Node, the home, the server and the profile; exits 1 when one is wrong                        |
| `web [options]`           | Opens the web UI of your running server in the browser, through a loopback gateway                   |

`web` finds your running server as `chat` does, proves it with its handshake, starts the web UI's
gateway on 127.0.0.1 and opens your browser on it, so the page reaches the server without the
browser ever holding its token. Build the page once with `npm run build -w @sheavly/web-ui`; with
`--dev-server <url>` it serves the page from a dev server on this machine instead
(`npm run dev -w @sheavly/web-ui`; its address is checked, and it must answer, before anything
else is looked for), and with `--no-open` it prints the link for you to open. It prints the
gateway's address, never the token, and never the one-time code unless you asked for the link;
Ctrl+C, SIGTERM or SIGHUP stops it at once with exit code 0, at any moment (also while it is
still starting, when it prints nothing)
([design](docs/design.md#the-commands)). Opening the link puts its code in the browser's command
line for a moment, which another user of the machine can read.

`conversations` works on the conversations your server holds, running or stored, through its
API, and picks the server as `chat` does: the one `BACKEND_URL` names (with `BACKEND_TOKEN`)
when it is set, else the running one it finds. With `BACKEND_URL` set it never falls back to a
found server: a missing token or an unreachable address exits 1. With no server found it says
how to start one and exits 1:

```bash
sheavly conversations list [--json]          # id, state, last active, title; newest first
sheavly conversations rename <id> <title...> # the words after the id are the title
sheavly conversations resume <id>            # the same as `sheavly chat --resume <full id>`
sheavly conversations delete <id> [--yes]    # permanent; asks first unless --yes
sheavly conversations migrate [<id>…] [--json] # give older conversations their channels, with a bar
```

An `<id>` is the whole id or its start, at least 4 characters, in any case; a start that
matches none or several conversations is refused and says which. `list` prints the first 8
characters of each id, the state (`running`: live on the server, so a chat you left with `/exit`
can be found; `stored`: kept on disk), the local time of the last activity as `2026-12-01 14:32`
and the title cut at 60 characters. `--json` prints one line holding an array of
`{ id, title, state, workspace, profile, startedAt, updatedAt }`, the whole title and the times in
milliseconds since the epoch. `rename` works on a running and on a stored conversation, and
renaming a stored one leaves its last activity as it was. `delete` is permanent and refuses a running
conversation (end it with `/close` in its chat first); it asks `[y/N]` on a terminal and, with no
terminal on stdin, refuses unless `--yes` is given. Any answer but `y` or `yes`, and the end of
the input (Ctrl+D), prints `not deleted` on stderr and exits 1, so a script can test the
command. Titles are your own text and are shown with
control characters escaped. `sheavly conversations list --help` shows the group's help.

`migrate` gives the stored conversations that predate the channel layout their channels
(`POST /stored-conversations/{id}/migrate`), one at a time and **oldest first**, so a Ctrl+C
leaves the newest, the ones you are most likely to resume, still to do. With no id it takes every
stored conversation of the server; with ids (whole or at least 4 characters, as above) only those,
and an unknown or ambiguous start is refused before anything is done. It only adds to the
conversation's `channels` folder (all its channels for a conversation with none; the one `tree`
channel for a conversation that has agent channels and no tree, built from its old stream and the
channels it has, which are never changed): its last activity (`updatedAt`), title, order in `list`
and every other file stay as they were. A migration that fails leaves no channels and no tree, so
running the command again retries it. A running conversation is skipped and counted, and so is one
that already has a tree (the summary says `already had channels`). The first migration of a very long conversation takes minutes: the server
keeps working past the five minutes Node waits for an answer, and the command asks again for up
to 30 minutes per conversation.

Progress goes to stderr and the summary to stdout. On a terminal stderr shows one redrawn line for
the conversation in hand, once it has run for a moment, and a last line for each one that did work:

```text
[12/40] 3f9a2c1e  [██████████░░░░░░░░░░] 53%  7/13 channels · 38s · all 27%
[12/40] 3f9a2c1e  ⠋ planning…  12s
[12/40] 3f9a2c1e migrated · 38s
```

The bar counts channels written; the server first plans (a pass over the whole conversation, with
no total yet), which shows the spinner. `all 27%` is how many of the run's conversations are
finished, shown for a run of more than one. The line is never wider than the terminal (80 columns
when it does not say): on a narrower one `all 27%` goes first, then the time, then the bar
shrinks (to 8 cells), then the channel count, and the percent stays. Without a terminal there are
no redraws: a `[12/40] 3f9a2c1e migrating…` line, then a line at each 10% (every 30 seconds while
planning), then the last line (`migrated · 38s`, or `failed (reason) · 38s`). A migration whose
first call timed out and that a repeated call found already done counts as migrated and says
`migrated (finished while waiting) · 38s`. `--json` shows no progress at all. A reason is the
server's text, so it is written escaped (a control character as `\u001b`) and cut at 40
characters in the lines and the summary. The summary, with a failure counted under the server's
reason code and the run does not stop for it:

```text
Migrated 12, already had channels 2,600, nothing to migrate 20, skipped live 1, failed 2 (reasons: incomplete ×1, quota ×1)
Processed 2,635 of 2,635 conversations (100%)
```

With `--json` stdout is one object `{ migrated, hadChannels, nothingToMigrate, live, failed: [{ id,
reason }], interrupted }` with full ids. Exit codes: 0 when nothing failed, 1 when a conversation
failed, 130 after a Ctrl+C. The first Ctrl+C stops the run from starting another conversation and
lets the one in hand finish (it finishes on the server whatever the command does), then prints
the summary with `interrupted` and exits 130 (a Ctrl+C that comes after the last conversation was
done interrupts nothing: the exit code is 0 or 1 as usual); a second Ctrl+C ends the command at once, and the
server goes on migrating that conversation. There is no `--dry-run`.

An unknown command or a missing one exits 2 with a message that points to `--help`; `--help` or
`-h` anywhere after a command shows its help and runs nothing (quote a first message that holds
one). A command that fails exits 1 with one line, and so does `serve` with an argument the
server doesn't read (it takes `--trust` only), before anything starts. `SHEAVLY_DEBUG=1` prints
the stack instead. Its modules are
`dispatch/` (the table of commands, the help and the exit codes), `serve/`, `service/`, `chat/`,
`connection/`, `conversations/`, `setup/`, `doctor/`, `web/` and `version/`, and `cli.ts`, the entry that wires them to the
process. It exports nothing.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
