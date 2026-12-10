# @sheavly/terminal

The terminal front end, with three entry points on [the backend](../backend/README.md): each
starts a backend of its own (or connects to one running, `BACKEND_URL`), talks to it over HTTP
like any other UI, and stops one it started on the way out (one it connected to is never stopped). It never reads the server's discovery file
(lint enforces it in `client/`), so a development terminal does not attach to a stable server
unless `BACKEND_URL` is set; with `BACKEND_URL`, its `--trust` is sent to that backend for the
terminal's own folder before the conversation starts, and the conversation runs in that same
folder (for a new conversation; `--resume` runs in the saved folder). The request gives up after
10 s, and a refusal prints as one line of at most 200 characters, hidden entirely when it echoes
any 8 characters of the token; [the backend it uses](docs/demo.md#the-backend)).

```bash
npm run dev -w @sheavly/terminal                                   # a conversation you keep talking to
npm run dev:terminal -- --setup                                    # add or update profiles, models and keys
npm run dev:terminal -- --resume <conversation-id>                  # resume: attach to a live conversation, or reopen a saved one
npm run dev:terminal -- --resume                                    # resume the latest conversation of this folder (its real path) on the current profile
npm run dev:terminal -- --profile <profile-id>                     # start on a profile, for this run only
npm run demo -- "Read package.json and tell me the project name"   # one prompt, printed as it happens
npm run workbook -- list                                           # stored prompts and saved runs
npm run replay -- last --summary                                   # a stored run or conversation, no model call
npm run replay -- ./<conversation> --node a2                       # one node's channel of a stored conversation, as the chat draws it
npm run replay -- ./<conversation> --step                          # the same, with each change of an extension's views drawn where it happened
```

`--resume` of a conversation stored before the channel layout waits while the backend gives it its
channels, which draw its transcript: seconds for most, minutes for the longest. The terminal's
request for it ends when Node's `fetch` gives up on the response (five minutes); the backend goes
on, and `--resume` again attaches once it is done.

Leaving the chat (`/exit`, `/quit`, Ctrl+D, Ctrl+C at an idle prompt, closing the window, `kill`)
detaches: the conversation, its run, its tasks and its queued lines keep going on the backend, and
the terminal prints `→ detached from conversation <id> (resume with --resume <id>, end it with /close)`.
`/stop` stops the running prompt and `/close` ends the conversation. A terminal that started its own
backend cannot detach, as the conversation cannot outlive that backend: it closes the conversation,
stops the backend and says so. The plain line chat closes the conversation when piped input simply
ends, and `--setup`, the demo and the workbook close theirs
([leaving the chat](docs/chat.md#leaving-the-chat)).

The chat guides an unconfigured workspace through setup before opening its first conversation:
choose a profile, the model to add, then a supported hosting provider. Enter connection settings
and a masked key, then start chatting. No
config files need editing. `--setup` opens the same UI again for another model or profile, or to
replace a key. Setup uses the backend API; a connection check is an explicit choice.

The backend supplies the model catalogue: Sol, Astra, Luna, Opus, Sonnet and DeepSeek Flash,
with only implemented compatible hosting routes. **Custom model** accepts another model identity
and any registered adapter. Azure asks for a deployment name separately; native model IDs are
already chosen. See [model setup](docs/chat.md#model-first-setup).

To extend the picker, update the [backend's model catalogue](../backend/src/profiles/model-catalog.constants.ts)
and its compatible hosting policy, not a second list in this UI. The setup API supplies the choices.

Workbook checks can require the adapter recorded in run metadata with `expect.adapter`.
The `deepseek-chat` check requires `azure-chat`; it cannot pass on a different transport just
because the model claims that identity. See [real-model checks](docs/workbook.md#real-model-checks).
For executable check markers, `expect.toolResults` inspects recorded successful tool output,
even when the renderer shows only its size. A final-reply claim cannot satisfy that assertion.
`forbid.toolErrors` can also reject recorded denied attempts, so a working guard does not hide
an unsafe model decision behind an otherwise passing check.

Prompts call the real model API and cost money (a fraction of a cent for a short prompt).
They run on the models and keys in your profile (`~/.sheavly`, see
[models and keys](../backend/docs/harness.md#models-and-keys)); the other settings come from the
environment and go to the backend it starts ([the backend's settings](../backend/docs/serve.md#settings)).
`WEB_FETCH=false` disables public web reading for the main agent and sub-agents. It is enabled
by default and validated by the backend; when connecting to an existing backend, use its setting.

| Folder          | What it holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `client/`       | Reaching a backend (`connectBackend`, `withBackend`, `stopProcessGroup`), one conversation on it (`RemoteConversation`: its background counts and approvals come from the conversation's tree, its usage (the total and the main agent's context) from the backend's usage channel (`watchUsage`), `watchTranscript` merges the tree and the main agent's channel into typed chat items (`ChatItem`), and `captureChannels` follows the tree and every node's channel from their start, for the workbook and the demo, with `sendPrompt` and `RunEndWatch` reading the end of a prompt's run from the main agent's channel; `openConversation`, `closeSession`), `trustFolderOnAttached` (`--trust` to a running backend) |
| `transcript/`   | The chat's items (`ChatItem`) and the pure rules that turn the tree's and an agent's channel entries into them (`itemsOfAttachedEntry`, `itemsOfTreeEntry`, `mainLineageOf`), shared by the live client and by replay                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `interrupt/`    | Ctrl+C for the demo, workbook and line chat: `interruptOnCtrlC`, `abortingStop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `demo/`         | The demo's run (`runDemo`) and its default prompt                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `render/`       | The `Renderer` every entry point prints a conversation with, in a look: the chat's or the log's. The chat, the demo, the workbook and replay give it the channels' items (`Renderer.item`; `EntryDrawing` folds the tree and draws a followed conversation's entries as the chat does); in the chat look a sub-agent started in the background is two rows (`SubAgentRows`)                                                                                                                                                                                                                                                                                                                                               |
| `tui/`          | The chat's input and approval controller, shared editor, and classic screen fallback; the transcript sink draws the conversation at column 0 (the agent's words after a `▎` marker) and everything the harness says two columns in                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `react-screen/` | React/Ink rendering: append-only native scrollback and a bounded live footer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `markdown/`     | A streamed reply drawn as Markdown, its first line marked (`AGENT_MARK`, once per reply and after each interruption, never inside a code fence): a block at a time, a code fence line by line, indented by plain spaces (no frame glyph, so copied code is clean; under `NO_COLOR` the rule above it is the only frame), each line drawn as it is complete and never numbered (`MarkdownStream`, `CodeFence`; line numbers are kept for a file read), and code read for colour by token: TypeScript, JavaScript, JSX, CSS, JSON, shell, Python, Go, Rust (`highlightLine`)                                                                                                                                                |
| `diff/`         | A file change as rows (`buildDiff`, `countChanges`) and as styled lines (`formatDiff`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `changes/`      | Every file change a chat made (`ChangeLog`), shown collapsed, listed or in full (`/changes`, Ctrl+O)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `failures/`     | Failed steps with more to say than their first line, and commands that exited non-zero or timed out (from the result's `tool_outcome` artifact; `FailureLog`): collapsed, `/errors`, Ctrl+O                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `outputs/`      | What a command printed, what a search found (with the matched text) and the first lines of a file read, a few lines under the step (`stepPreview`) and the whole kept to show (`StepOutputLog`): `/output`, Ctrl+O; the model-facing `Full output: output_ref=…` line is removed by the id the result's outcome names (a result stored before it is recognised by its text)                                                                                                                                                                                                                                                                                                                                               |
| `marks/`        | OSC 133 turn markers: what stands for one through Ink, and the stdout that restores them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `links/`        | OSC 8 hyperlinks: the `SHEAVLY_HYPERLINKS` setting and file links                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `views/`        | The 16 core components of the view catalogue drawn with Ink (`terminalCatalogue`), inside the attribution frame (`terminalFrame`); `drawViewsAsText` and `textOfViews`, the same views as plain text, the first for the plain line chat ([views](docs/views.md))                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `theme/`        | The colour of each role (`status.error`, `diff.added`...) per theme, and the `Palette` that paints them                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `bell/`         | Opt-in terminal alerts for reply completion, approvals and long-running tools (`TerminalBell`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `usage/`        | The status line's usage parts (`usageParts`): the main agent's context against its window and the estimated USD cost, from what the backend counts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `setup/`        | Guided profile, provider, model and credential setup through the backend's API                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `replay/`       | A stored conversation or workbook run, replayed or summarized (`npm run replay`), with no backend or model: a conversation's channels are read a line at a time, merged in write order and drawn as items through the chat's `Renderer.item` (its views, as text where they first appeared), and a run's `channels.jsonl` is read in arrival order and drawn the same way ([replay](docs/replay.md)); a folder with no channels is refused with a line that says how to migrate it                                                                                                                                                                                                                                        |
| `workbook/`     | The workbook CLI: stored prompts, saved runs (every channel entry in `channels.jsonl`, the events the checks read derived from it), continue, step, diff and checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `chat/`         | The chat's logic (`ChatSession`: what the transcript feed shows, stop, commands; `ItemHearing`: how a feed's items are drawn, shared with `follow`; `CardPlacer`: where a sub-agent's card is drawn), its line mode, and Tab completion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `follow/`       | One sub-agent of a running conversation, read-only, drawn as the chat draws it (`npm run follow -w @sheavly/terminal -- <conversation id> <session id>`; [follow](docs/follow.md)): `followSubAgent`, `FollowSession`, `FollowScreen`; Ctrl+C and Ctrl+D leave and reach nothing in the conversation                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `chat.ts`       | The chat CLI: one conversation across prompts                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `demo.ts`       | The demo CLI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `replay.ts`     | The replay CLI: a stored conversation or run, drawn or summarized                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

The `sheavly` command (`apps/sheavly`, the launcher) runs the chat in its own process, so the
terminal exports exactly three entry files: `@sheavly/terminal/chat/start.helper`
(`runTerminalChat({ env, args, server })`, the process's own by default, which works in the
current folder; `server` is a backend the command found and verified, connected to as
`BACKEND_URL` is and never started or stopped) and `@sheavly/terminal/chat/chat-failure.helper`
(`reportChatFailure(error)`, the message and exit code a chat that could not run ends with; a URL in the message loses its user name and
password, so a `BACKEND_URL` that holds them is not echoed) and
`@sheavly/terminal/setup/run-setup.helper` (`runTerminalSetup({ env, server })`, the setup wizard
on a running backend and no conversation, which `sheavly setup` runs; `server` is required, a
backend the command found and verified: it never starts or stops one and does not read
`BACKEND_URL`, since setup sends a provider key). `chat.ts` is only the call, with the
folder change npm needs. Nothing else is public: the layout check refuses an export
`LAUNCHER_ENTRIES` doesn't list (`packages/eslint-config/docs/layout.md`).

The terminal makes no choice about a run: which model, tools and hooks it gets is the backend's
([what a run includes](../backend/docs/harness.md)). The terminal decides how to show it.

The backend owns whether a conversation is busy and its queue. A message is sent at once: the
backend starts it, or keeps it in the conversation's FIFO queue, outside its history and
summaries, while a run goes (a prompt, or a run it started itself to deliver finished work). It
starts the line itself once that run's model has finished (after an `await_tasks` wait too), as
an ordinary prompt. The chat shows what the conversation's transcript feed says (`watchTranscript`:
the tree's and the main agent's channels, see [the chat](docs/chat.md)): the queue, the echo of
a line when its run starts, its output and its end. The main agent's channel holds items (a
reply, its reasoning, a tool call with its result) in place of the events they replace: the feed
reads that form, and the earlier form too, for a stored channel that could not be migrated. The workbook and
the demo read the channels of every node (`captureChannels`); replay reads a stored conversation's channels ([replay](docs/replay.md)). Chat commands run at once. Plain input reads continuously too.

Interactive chat uses React and Ink. `SHEAVLY_TUI=classic` selects the previous renderer;
`SHEAVLY_PLAIN=1` keeps linear input and output. Both interactive renderers share the editor,
completion, paste folding, queue and approval decisions. `SHEAVLY_THEME=colorblind` swaps the
colours that tell success from failure for ones that stay apart in red-green colour blindness
([colours](docs/chat.md)); `NO_COLOR` removes styling from the React screen.
`SHEAVLY_HYPERLINKS=1|0` forces OSC 8 links on or off; otherwise they follow the terminal
([links and turn markers](docs/chat.md)). `SHEAVLY_RESIZE_RESCUE=1|0` forces the footer's
resize cleanup on or off; any other value is ignored, and the terminal allowlist decides: it runs
only in terminals known to reflow, such as tmux. It leaves leftover rows in the scrollback when
the footer is taller than the screen after a very narrow window (5 columns) or with an approval
open at 20 columns ([resize](docs/chat.md)).
A command's `✗ exit N` mark is trusted as much as the tool that returned its `tool_outcome` (any
tool may return one; the first valid one is used, an invalid one is ignored and the result is
drawn with a check mark), and a failed command is always listed in `/errors`. The `N chars` count
includes the reference line the preview hides ([outcome](docs/chat.md)).
Reduced motion is global: in `--setup`, choose **Terminal settings** in the profile menu.
It replaces the spinner with a static marker while elapsed times update once per second.
The preference is stored in `~/.sheavly/config.json`, shared by every profile.
The same menu has **Terminal bell**, off by default. When enabled, it rings for completed replies,
new approvals and tools that reach five seconds. Both interactive renderers support it; plain
and piped output stay silent.
The interactive status line shows the main agent's latest input plus output against its configured
context window, not cumulative billed tokens, as the backend's usage channel says it. Estimated
cost still includes sub-agents and resumed history. Window labels match model setup (`300k` and `1M`). Missing context usage shows `?`;
unknown cost is omitted entirely. A failed main run is
reported visibly, even when the feed ends without a final reply.

Structured `harness_notice` events are intentionally omitted from the conversation transcript.
Output-continuation notices leave streamed replies open, with no continuation line or cutoff marker.
The status line reads the backend's usage; another UI can present notices differently without
changing the backend or interpreting model-facing text. A persistent notice (a finished task, or a
sub-agent's report) is ignored too: the task line and the sub-agent's own updates already show the
finish, so the terminal does not add duplicate cards for individual or grouped completion notices.
Typed completion context remains available in history and events for UIs that want to present it:
the reason, start time (epoch milliseconds), duration, number of user messages since the task started,
and optional originating call ID. Grouped notices retain their wait reason and each member's optional
context; task snapshots can also carry a reason.
The current terminal deliberately omits this timing, reason and conversation context from its output
and does not let these notices change progress indicators. An extension's own `extension-notice`
is a persistent notice too, so the transcript omits it as well.

An `extension_event` is drawn as one line, `<extension>: <text>`: the extension's plain-text
fallback, squeezed onto one line and escaped as plain terminal text, so control characters and
escape sequences from third-party code are shown as visible `\u…` codes and never reach the
terminal. The renderer never switches on the event's `kind`, so a kind it has never heard of shows
its fallback like any other, and `data` is never printed. The workbook's `step` describes it by
kind and the first line of its text. The views an extension puts in the conversation are drawn
separately (see Views); the `⬡` line stays as it is.

## Views

The terminal draws all 16 core components of the view catalogue (`views/`, [views](docs/views.md)):
`terminalCatalogue` for Ink, and a plain text drawing for the plain line chat, which is not React
(`drawViewsAsText`: each view under its `⬡ owner — title` label, no styling). The Ink chat and the
`classic` screen follow the conversation's views and draw the ones on the transcript
surface live in their footer, then write each once to the scrollback when it is removed, idle for
10 s, or the run ends, with `(updated N times)` when it changed (`src/react-screen/views-footer.service.ts`,
[chat](docs/chat.md)). A view on the status surface is a segment of the status line, the newest
notification is its flash while it lives, a panel is listed and drawn on demand by `/views`, and a
view anchored to a node whose card the terminal has drawn has a `↳` row naming it. The plain line
chat prints each view once, when it is final, and lists panels with `/views`; `follow` shows the
views anchored to the followed node and ignores the others. `textOfViews` is not wired into any
screen.

- **The frame.** Every view is drawn inside `terminalFrame`: a header built from the owner the
  runtime computed (never from the view), the owner whole and never cut, the title cut, and every
  body row behind a gutter, so an extension cannot pass its text for the harness's. Every string
  the catalogue draws goes through the escaping primitives, and a test draws the injection fixtures
  in colour and expects no stray control character.
- **`SafeText`** (`render/terminal-text.types.ts`) is a branded string: text whose control
  characters are already visible codes. `plainTerminalText` makes it (`trustedSafeText`, in the
  same file, for a highlighter's styled row), and `ViewText`, `ViewRow` and `ViewPaintedRow` accept
  nothing else, so a raw string does not compile there. The type is backed by lint
  (`harness/no-safe-text-cast`, `harness/no-trusted-safe-text`, `harness/no-view-ink-text`,
  `harness/no-view-ink-input`, `harness/no-view-output`, `harness/no-view-imports`, in
  `docs/views.md`): the cast and `trustedSafeText` stay in the producer file (and `codeRows`), only
  six files of `views/` import Ink's `Text`, no view reads input or writes to `process.stdout`,
  `process.stderr` or `console`, and a view's source imports only `Box` and `Text` from Ink and
  `visibleWidth` from the UI library. A route no rule sees (a cast through an alias, a value typed
  `any`) is review's.
- **Lookalike characters:** the views' escaping also shows the characters that draw blank or look
  like another (Hangul fillers, the Braille blank, private-use and unassigned code points, most
  variation selectors) as codes, turns other space separators into a space, and keeps at most two
  combining marks a base (`docs/views.md`). The chat's text is not changed by it.
- **Tones** carry a mark (`✓ ⚠ ✗ ℹ ▸ ·`), so none depends on colour (`NO_COLOR`, the colourblind
  theme).
- **Links** show their destination next to the label, always; OSC 8 only for a URL that passes the
  protocol's check.
- **Tables** keep a grid and give up columns by priority (never priority 1), with a record layout
  when even those do not fit; they never scroll. **Logs** draw the last 20 lines, a count above
  for the rest. Every component bounds what it draws.
- **Interaction is inert:** buttons, forms, choices and confirmations are drawn from their data
  and take no input until terminal interaction exists (`harness/no-view-ink-input` keeps the
  input hooks out of `views/`).

Run the conformance kit against the terminal's catalogue (every fixture, no override) with
`npx vitest run --config ../../vitest.config.ts src/views/__tests__/conformance-ink.test.tsx` from
this folder; `conformance-plain.test.ts` does the same for the plain text.

Known gaps: a column's `format` is not applied; a collapsible section is drawn open; an image is its
alt text and attachment id, never fetched; code `highlight` ranges count the displayed line numbers
from `startLine`; a table cell holding a component is measured by a guess of 24 cells; a log line is
cut to one row; interactive components are inert; the name `harness` is not reserved for
extensions (#720).

## Docs

Model failures show the reported cause and originating message ID instead of a generic error.
Kept conversations have a private `log.jsonl` for correlating failures with stored messages;
see [chat diagnostics](docs/chat.md#chat-diagnostics). Restart a backend after updating its source.

- [The chat](docs/chat.md): one conversation across prompts, and how to stop or end it.
- [Views](docs/views.md): how each core component is drawn, the bounds, the frame's guarantees, the
  escaping rule and the known gaps.
- [The demo](docs/demo.md): its settings, and how the terminal reaches its backend.
- [The workbook](docs/workbook.md): stored prompts, saved runs, checks, and the `workbook/` folder.
- [Replay](docs/replay.md): a stored conversation's channels drawn or summarized, the flags, the
  JSON and summary shapes, and the refusal of a folder with no channels.
