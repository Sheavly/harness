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

| Command                   | What it does                                                                                      |
| ------------------------- | ------------------------------------------------------------------------------------------------- |
| `--version`               | Prints the version of this package                                                                |
| `--help`                  | Lists the commands; `sheavly <command> --help` says what one takes                                |
| `serve [options]`         | Runs the backend in the foreground with the environment's settings and `--trust`                  |
| `chat [options]`          | Opens the terminal chat on your running server, or the one `BACKEND_URL` names                    |
| `connection --json`       | Prints your running server's connection as JSON, token included, to a pipe (a secret)             |
| `conversations <command>` | Lists, renames, resumes and deletes your conversations: list, rename, resume, delete              |
| `service <action>`        | Runs the server as a systemd user service: install, uninstall, start, stop, restart, status, logs |
| `setup`                   | Runs the guided setup (profile, model, key) on your server, or one it starts and stops itself     |
| `doctor`                  | Reports Node, the home, the server and the profile; exits 1 when one is wrong                     |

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

An unknown command or a missing one exits 2 with a message that points to `--help`; `--help` or
`-h` anywhere after a command shows its help and runs nothing (quote a first message that holds
one). A command that fails exits 1 with one line, and so does `serve` with an argument the
server doesn't read (it takes `--trust` only), before anything starts. `SHEAVLY_DEBUG=1` prints
the stack instead. Its modules are
`dispatch/` (the table of commands, the help and the exit codes), `serve/`, `service/`, `chat/`,
`connection/`, `conversations/`, `setup/`, `doctor/` and `version/`, and `cli.ts`, the entry that wires them to the
process. It exports nothing.

## Docs

- [Design](docs/design.md): how it works, and how to extend it.
