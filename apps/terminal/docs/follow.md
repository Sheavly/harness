# Following a sub-agent

`follow` shows one sub-agent of a running conversation on the terminal, read-only, drawn as the chat
draws it: its task as the first message, then everything it says and does, and a status line with
its model, state and usage. A UI that shows sub-agents next to each other (the tmux client's panes)
runs it in a pane, instead of drawing the agent itself and differing from the chat.

```
npm run follow -w @sheavly/terminal -- <conversation id> <session id>
```

The session id is the sub-agent's (its node in the conversation's tree). It attaches to a backend
that is already running: set `BACKEND_URL` and `BACKEND_TOKEN`. It never starts one.

## What it shows

- The agent's task first, as the user's message: its channel begins with a run started by a prompt,
  and that text is drawn as the chat draws the main agent's prompt.
- What the agent does, from the start of its channel (a sub-agent that is already running or ended is
  replayed whole), and then as it happens: its reply as Markdown, its tool calls and their results,
  its reasoning, its errors. The rows are the chat's: the `Renderer` and the chat's look draw them,
  and a sub-agent's text is escaped as the chat escapes it (a terminal sequence, a bidi control or a
  very long line in it is shown as text and never acts).
- A sub-agent of the followed agent as a card where the followed run calls the tool that started it,
  as the chat shows the main agent's. A sibling's or an unrelated agent's card is not shown.
- The views anchored to the followed node, the views an extension put about this agent: each is
  drawn live above the status line and written once to the scrollback when the extension removes
  it, when it has not changed for 10 s, at the end of each run of the agent, when the agent ends
  (before the line that says so) and when you leave, as the chat does ([chat](chat.md), "Extension
  views"). A view anchored to another node, and a view with no anchor, is not shown, and one
  whose anchor moves to another node reads as removed, so its last state is written. There is
  no status line to spare for a status view and no `/views`, so a status, notification or panel
  view anchored to the agent is drawn as a transcript view and is not lost. A views feed that
  is lost is one line, `✗ lost the views: <reason>`, and changes no exit code; a backend that has
  no views channel says nothing.
- The status line: `working` while the agent runs, `ready` while it is idle between prompts, `ended`
  once it has ended; the model it runs on and its effort; `mode: read-only`; and the agent's own usage
  (its cost and how full its context is), not the conversation's. The model is its name, as the
  conversation lists its models (read once, before the agent is found, through `ModelNames`); a
  model the conversation does not list, or a conversation whose details cannot be read, says
  `model unknown`, never an id.
- When the agent ends, everything is drawn, the end is said (`sub-agent ended: <state>`), and the
  screen stays until you leave, and leaving exits 0. If the conversation closes after the agent
  ended, nothing changes (nothing more is drawn) and Ctrl+C exits 0. If the tree, the usage or the
  agent's channel is lost before the end (the conversation closes, the connection drops), the lost
  feed is said (`lost the live feed: ...`) and the screen stays too, but leaving then exits 1, so a
  script can tell a lost feed from a clean end. An agent's channel that ends without the agent's
  own end counts as lost.

## Read-only

It reads and sends nothing: only the tree, the views, the usage and the agent's channel are read
(and, while a view anchored to the agent is live, the channel of the node its log binds to: any
node's output, from its last 64 KiB, which a view may name, after one read of the tree to know
whether the node is a command or a service, the only kinds that have output), and it never sets
`approvals` on the tree, so it is never the client an approval waits for. There
is no editor, no prompt and no approval to answer. Ctrl+C and Ctrl+D leave, and no other key does anything; leaving
stops its own reads and restores the terminal. They never stop, interrupt or close the conversation
or the agent. A hangup, an interrupt or a terminate signal from outside leaves the same way, while
the screen is up and while the backend has not answered yet, and only ends the follower.

| How it ends                                                      | Exit code     |
| ---------------------------------------------------------------- | ------------- |
| Ctrl+C or Ctrl+D, the agent running or ended                     | 0             |
| Ctrl+C or Ctrl+D after the conversation closed following the end | 0             |
| Ctrl+C or Ctrl+D after a feed lost before the end                | 1             |
| A refusal (see below)                                            | 1             |
| `SIGHUP` (a closing terminal), `SIGINT`, `SIGTERM`               | 129, 130, 143 |

## Live conversations only

A conversation that is stored or closed is not served by the backend's subscribe route, so it is
not running here, and `follow` never reopens, resumes or closes a conversation to follow it.

## Refusals

Each is one line on stderr, with exit code 1, before anything is drawn:

| When                                               | It says                                                                                                                                                           |
| -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The command line is not two words                  | `Usage: follow <conversation id> <session id>`                                                                                                                    |
| Standard input or output is not a terminal         | `follow draws a screen and needs a terminal: standard output is not one` (or `standard input is not one`, or `neither standard input nor standard output is one`) |
| No `BACKEND_URL` and `BACKEND_TOKEN`               | `follow attaches to a backend that is already running: ...`                                                                                                       |
| The conversation is stored, closed or unknown      | `conversation <id> is not running on this backend: ...`                                                                                                           |
| The node is not in the conversation                | `there is no node <id> in this conversation`                                                                                                                      |
| The node is the main agent                         | `<id> is the main agent: follow shows one sub-agent, ...`                                                                                                         |
| The node is a command, a service or an extension's | `<id> is a command, not a sub-agent: ...`                                                                                                                         |

There is no plain-line form: without a terminal it refuses.

## Colour and theme

`NO_COLOR` (set, even to an empty value) removes the styling, as in the chat, and `SHEAVLY_THEME`
picks the theme (a name there is not fails before anything is drawn). Reduced motion and the bell are
the chat's settings and are not read: `follow` makes no request for them.

## How it is built

`ItemHearing` (`chat/item-hearing.service.ts`) is the step the chat and `follow` share: it turns the
items of a feed into rows through the `CardPlacer` and the `Renderer`, so the same items are the same
rows in both, and a test feeds one list to the chat's session and to the follower's and compares what
they draw. `TranscriptSink` (`tui/transcript-sink.service.ts`) is where the text lands on a view.
`ReactView` takes `readOnly`: it builds no editor and reads no keys itself, and `FollowScreen` adds the
one handler that knows Ctrl+C and Ctrl+D. `followSubAgent` (`follow/follow-feed.helper.ts`) reads the
tree, finds the sub-agent in it (`followedAgentOf`), and follows its channel from `start`
(`followNode`) and its usage (`watchNodeUsage`). `followNodeViews`
(`follow/follow-node-views.helper.ts`) follows the conversation's views through a
`RemoteConversation` that asks the backend nothing (`RemoteConversation.at`), once the agent is
found, and keeps the ones anchored to the followed node.
