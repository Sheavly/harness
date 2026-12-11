# The chat

One sub-agent of a running conversation is shown on its own, read-only and drawn as this chat draws
it, by [`follow`](follow.md).

## Chat diagnostics

Kept chats have a private `log.jsonl` beside `history.jsonl` and the `channels/` folder under
`~/.sheavly/profiles/<profile-id>/workspaces/<workspace-key>/conversations/<chat-id>/`.
The startup line prints the chat ID. Find its log with:

```sh
find ~/.sheavly -path '*/conversations/<chat-id>/log.jsonl'
```

Each line is a log entry: `level`, `event`, `time`, and the fields of that event. Entries include
chat/session IDs, the model and originating user-message IDs. Look up `messageId` as a user
message's `id` in history, and find the run's events in the main agent's channel under
`channels/`. The modern UI reports run
errors with that message ID too. Run failures (`run.failed`) include selected error details, a
bounded stack and cause chain. Tool and hook failures (`tool.failed`, `hook.failed`) name their
tool call or hook. A failure the backend itself hit while serving the chat (a request that
answered `internal`, a prompt that failed in the background) is in the same file, with its stack.
Prompts, tool inputs and successful outputs are not copied. Credential forms and identity-shaped
text are redacted, but error text and paths can still be private: review logs before sharing.

## Model-first setup

Run `sheavly setup` (or `npm run dev:terminal -- --setup`, which also opens a chat afterwards),
choose a profile, then **Add a model**:

1. **What model do you want to add?** Select a backend-provided model, or **Custom model** and
   enter its name/identifier.
2. **How do you want to host it?** Select a compatible, registered hosting route. GPT models offer
   Azure, OpenAI and AWS Bedrock; Claude offers Azure and AWS Bedrock; DeepSeek Flash currently
   offers Azure (Bedrock does not serve it). Other native providers are not advertised as working
   routes without their adapters.
3. **Context size**: "300k" (the default) or "1M", how much context the agent is told it has. It
   paces itself by it, so a smaller size tends to cost less; it limits nothing the provider accepts.
4. Enter that route's connection details and masked key. Azure deployment names may differ from
   the chosen model. Native model IDs are filled in without asking the same question again.
   AWS Bedrock asks for a Region, the **inference profile** (a prefix, then the model, such as
   `us.anthropic.claude-sonnet-5-5`; you choose the prefix, and `global` lets requests run in any
   Region), for Claude the output limit per reply, and **Credentials**: `api-key` (a Bedrock API
   key) or `access-key` (an IAM access key ID and secret access key, and a session token if they
   are temporary). Setup then asks only for the secrets of the way you chose; they are stored apart
   from the model's settings. Editing the model to sign in the other way asks for the new way's
   secrets again, which replace the old way's. The profile must be the chosen model's own. See [models on Bedrock](../../../packages/providers/docs/backends.md#models-on-amazon-bedrock).
5. Save and finish (a chat then opens, unless this was `sheavly setup`), or explicitly test the
   connection (a small paid API call).

The selected identity is stored as model metadata, separate from hosting settings and credentials.
It records the user's selection, not a verified cloud deployment inventory. DeepSeek's Azure
preset uses Chat Completions and enables plain-reasoning replay, not encrypted Responses items.
Its portal Chat endpoint is accepted directly. Thinking mode is a separate advanced option,
left at the deployment default unless explicitly selected. Advanced settings
remain editable. Existing model definitions without identity continue to work unchanged.

## Running a conversation

One conversation you keep talking to, in the terminal: `npm run dev:terminal` from the repo root
(from source), `npm run dev -w @sheavly/terminal`, or `npm run start -w @sheavly/terminal` (built
first, then plain Node), or `npm run dev` / `npm run start` inside `apps/terminal`.
`npm run dev:terminal -- "first message"` starts with that message. It works from the folder you
start it in (the default workspace), and calls the real API, so it costs money. The root has
`dev:terminal` but no plain `dev` or `start`: each UI has its own.

- Each message continues the same conversation, on the [backend](demo.md#the-backend) the chat
  starts: the model sees the history so far, in one session, idle between messages. The chat is
  a UI like any other: it reaches the conversation only over HTTP, as an editor would.
- **On a terminal it is a screen**, drawn on the terminal's main screen: what has happened scrolls
  up into the terminal's own history, so its scrollback, search and text selection keep working,
  and only the bottom is redrawn (the line being written, a question waiting for you, queued
  messages, a status line and the editor). The status line says what it is doing (`ready`,
  `working`, `waiting for you`), the model, the branch of the working root once the agents chose
  one (`⎇ <branch>`, refreshed after each turn), the folder's permission mode (`allow all` in red)
  and what runs in the background (`2 tasks and 1 service running in background`: finite work
  and services counted apart, each only when some run). Without a terminal (piped input, or
  `SHEAVLY_PLAIN=1`) it reads and writes lines, as it always did.
- **What the chat follows.** The transcript, a run's text and steps, is read from the transcript
  feed below, not from the conversation's stream (which nothing in the terminal reads;
  the demo, the workbook and replay of channels read the same channels the feed does, and draw
  their items the way the chat does).
  What runs in the background and what waits for you are read from its tree channel
  (`QUERY /conversations/{id}/subscribe`), through the client's `watchTree` and `watchTreeApprovals`:
  the status line counts the nodes that run under the main agent (a sub-agent, a service, any other
  node a task), from their opening to their end, so a command that starts and ends while no prompt is
  open is counted too, and nothing is counted twice. An approval shows once when it is asked, with
  the title of the sub-agent that asked it (none for the main agent), and goes when it is answered,
  here or elsewhere. Each of them is a connection that resumes after a drop; one lost for good says
  so in the transcript (`✗ lost the background status`, `✗ lost the approval stream`). A tool that
  asks while the approvals connection is down is refused, not held.
- **The transcript feed.** `RemoteConversation.watchTranscript` is what the chat shows the
  transcript from: it merges the conversation's tree channel (its queue, a prompt that started or
  was refused, a storage failure, an extension's notice, and a card for each sub-agent that starts,
  says what it does or ends, with its depth, top ancestor and the tool call that started it) and the
  main agent's own channel (where each run starts, its loop events, and a note for an event too
  large to be stored, from the moment it is followed) into `ChatItem`s. Items of one channel arrive
  in order; between the two no order is defined, so a run's items are matched to its prompt by
  message id. It resolves once both connections are accepted, and the chat sends its first prompt
  after that. It ends when its signal aborts or when either channel ends, with the other stopped; a
  feed that fails, or ends while the chat did not ask to stop, is lost: the chat says
  `✗ lost the live feed`, a run still going is `failed`, and nothing it was owed is waited for.
  - A run starts at its `run_started` item: a prompt's is the line the user sent, echoed with `›`
    from the item's text; a wake is a run the backend started itself, with no echo. A run still
    going when another starts has lost its `done`, so it ends `failed` first. A run ends at the main
    agent's `done`.
  - A line sent is owed until it is finished with, by its message id: its prompt run's `done`, a
    refusal, or a client's edit of the queue that took it out. Waiting for the chat to be idle (the
    end of piped input) waits for those, so two identical lines are told apart and a wake run's
    `done` pays nothing.
  - A sub-agent's card says, in a small text after `started` (and on the `running as` row of one
    started in the background), the name of the model it runs on, as the conversation lists its
    models (`ModelNames`, filled from the conversation's details; `◆ Review started · Sonnet 5.5`).
    The name is one escaped line cut to `MAX_CARD_MODEL_CHARS`; a model the conversation does not
    list is left out, so an id is never shown, and the plain log look is unchanged. Only the screen
    chat and `follow` are given the names: the line chat, the demo, the workbook and replay draw
    their cards without a model.
  - A sub-agent's card is drawn where the main agent calls the tool that started it: a card of a
    sub-agent of the main agent is held until the main agent shows that call, with what comes about
    that sub-agent after it, in order. A card with no call, one of a deeper sub-agent and one whose
    call was shown already are drawn at once. At most 50 items wait, the oldest giving way, and the
    run's end lets all go. A message sent to a sub-agent is not drawn: no channel carries it. The
    chat look waits one step more for the start card of a sub-agent the main agent launched: for
    the call to complete, since `start_agent` returns its background task at once, so the card
    and the call are drawn as one row ("A sub-agent started in the background is two rows"
    below). A call that completes with no task lets the card go after it, and a call drawn before
    its card came leaves nothing to wait for. That layer holds the cards in the order they came, so
    a call id a provider repeats still gets every card drawn once; it holds only the start card of
    a direct sub-agent (depth 2), since a deeper one names a call of another agent's session that
    this feed never shows, so that card is drawn at once, in order. It holds at most 1000 start
    cards (`MAX_TRACKED_ITEMS`, where the placer above holds 50): the card that arrives past that
    is drawn at once, and none is ever dropped.
  - **A node of a kind the terminal does not know** (`<extension>.<name>`, such as `lint.check`) is
    a task row, drawn from the common fields and the `text` fallback and never from `data`: when it
    starts, when its title, status text or `text` changes, and when it ends. The row is
    `⬡ <title> [<kind>] <state> · <status> · <preview of text>`: the kind as a small label, so a
    title cannot pass for a built-in's, the state in the words the tree uses (`running`,
    `completed`, `failed`, `cancelled`, `lost`), the status text and a preview of `text` only when
    there are some (a `text` that only repeats the title, which is what the host puts there until
    the extension sets one, is left out). The plain log and the plain line chat draw the same row
    as `⬡ [<kind>] "<title>" <state> · status: … · text: …`. Each string is the extension's and is
    never drawn raw: runs of white space (a newline included) become one space, every control,
    format (a direction override, zero-width or tag character) and line or paragraph separator
    character is shown as a visible `\uXXXX` escape, and the kind, title and status are capped at
    80 characters and the preview at 120 as drawn, with an ellipsis, so a row is one line however
    long or hostile the text. The node is also counted in the status line's background tasks while
    it runs, as before. It is drawn from the tree channel the chat already follows: no request is
    made for it, and there is no list of tasks to open (the terminal has no `/tasks`), so a row is
    in the scrollback where it happened, never rewritten.
  - An event too large to be stored is one line saying it is too large to show: "the result of
    ‹tool›" for a tool result whose call is named, and the event's type for any other event. A
    call it names is no longer running.
  - **The item form.** A main agent's channel holds its items (a reply's text, its reasoning, a
    tool call with its result) in place of the events they replace, and says what is in progress
    with `live` frames that have no cursor. A channel the migration could not read stays in the
    earlier form, which older releases wrote, and is served as it is. The feed tells of a stored `item` entry and of a live
    frame as an `item_event` (a completed item, an item started, a message's text grown), in order
    with the channel's other entries, which stay as they are (`usage`, `turn_end`, `done`, the
    notices). A channel is in one form or the other, and the chat reads both: the backend writes
    only the item form, and the earlier form is kept readable for the channels that could not be
    migrated, so the tests feed both forms.
  - The text of a message is drawn as it grows: the chat keeps how much of each open message it
    wrote and draws only what a delta holds past that, so a snapshot or a repeated delta is not
    written twice. A delta that starts past what was written means text was missed: nothing is
    drawn for it, and the completed item (which holds the whole text) fills the gap, as it draws a
    message no delta announced (a stored log). A tool call is drawn whole when its item completes
    (its title, then its result, a task's "running in background" line, or "too large to show"),
    in the order the tools settle, not the order they started; no title is held. The footer lists
    a tool from its item's start, named by the call's id or the item's own when it has none. The
    "N tools in parallel" line counts the tool items started in a turn and is drawn when the turn
    ends; a log read from the store, which never saw them start, draws none. A sub-agent's card held
    for a call is let go when the item of that call starts or completes; an item with no call id
    cannot be matched, so its card waits for the run's end.
- **Extension views.** A view an extension puts in the conversation's views
  channel is drawn through the view catalogue (`views`, [views](views.md)), in its attribution
  frame (`⬡ <extension> — <title>`), and never from its own strings. The chat follows the channel
  next to the usage and shows a view by the surface it is on: a transcript view live in the footer
  and then in the scrollback, a status view and a notification in the status line, a panel on
  demand with `/views`, and a view anchored to a node with a row naming its card. This is the Ink
  screen; the `classic` screen, the plain line chat and `follow` show views as the bullets after
  these say:
  - **Live.** A view that is live is drawn in the footer, above the status line and under the
    reply being written; the approval, the editor and the queue keep their rows first. It changes in place as the
    extension updates it, redrawn at most every 100 ms (the updates in between are drawn together).
    The footer gives the views at most a third of the screen's rows and at least 3
    (`footerViewRows`); a view taller than that is cut from the bottom, and the last row says
    `… N more rows`, with `and M more views` when views past those rows were not drawn (the views
    are drawn in order only until the rows are filled, and each is drawn again only when it
    changes). While a view is live the footer keeps the most rows it has taken, never more than
    the views are given, so it does not jump as the view changes. A view that cannot be drawn is
    one row, `⬡ <extension>: view could not be drawn`, in the footer and in the scrollback, and
    the first such failure of the chat is one line, `✗ a view could not be drawn: <reason>`.
  - **Written to the scrollback.** A view is written once, whole (up to 200 rows, then
    `… N more rows`), in the transcript where it happened, and leaves the footer, when
    - the extension removes it (any reason: closed, expired, the owner stopped, the conversation
      closed),
    - it has not changed for 10 s (`VIEW_IDLE_MS`, counted by this terminal's clock from when it
      last saw the view change, or first saw it: a view that was quiet for hours before this
      terminal attached is written 10 s after the attach, below the history),
    - the run ends, or
    - the chat is left.

    A written view that changes again is live again and is written again by the next of these,
    once for each revision, never twice for the same one. A reply that is streaming is not ended
    by it: the view is written between two parts of the reply. A view that changed since it was
    first drawn or last written ends with a dim `(updated N times)` (`(updated 1 time)` for one).
    A view leaves the footer at once and is written on the next tick of the same 100 ms timer
    that redraws, at most 400 rows in one tick (`COMMIT_ROWS_PER_TICK`): views past that in one
    tick are not written, and one line, `… N views not shown`, says how many. A flood of views
    put and removed therefore costs the scrollback a bounded number of rows, not one block each.

  - **A log bound to a node.** A `log` whose `source` is a command's output or an extension
    node's entries ([views](views.md), "A log bound to a source") shows the lines of that node, not
    lines the extension put: the chat reads the node's own channel (from its last 64 KiB of output
    or its last 1,000 entries; the first line may be cut short) and the view's revision does not
    change while the lines do. Every live bound view is followed, whether the footer has room to
    draw it or not, so the block written later has the lines. At most 16 sources are read at once,
    and **a source that never ends holds its view and one of those 16 slots for as long as the
    chat runs**: a command that is silent but alive is still live, and there is no age limit.
    Sixteen such views use every slot, and a log that comes after them says
    `(live log: <node>, not available: too many live logs)`, in the footer and in the block
    written for it later (the plain chat prints the same words under the block): that node's output
    was not read here and is not in the scrollback; it is in the node's own channel. A slot is free
    again when a source ends or its view's block is written, and a log that waited then opens. A
    node with no output of its own (an agent) is not followed for output: its log says
    `(no output)`. In the footer a log is given the
    rows left under its own header (the footer keeps the first rows of a view, and the newest lines
    are the ones to show), redrawn on the same 100 ms timer however fast the lines come. **A view
    whose source is being read is not idle**: it is written only when it is removed, the run ends
    or the chat is left, and 10 s after its source ended it counts as quiet like any other view.
    What is written is the tail the log holds at that moment: its last `tail` lines, at most 190
    rows (`COMMIT_LOG_ROWS`); two such blocks in one tick exceed the 400 rows a tick writes, and the
    second is told as `… N views not shown`. The reading stops once the block is written or dropped,
    and a view that changes again afterwards is followed again from the node's tail. A log draws
    plain words: a colour a line asks for (`ansi: sgr`) changes nothing visible in this version.
    The plain line chat prints nothing of such a view while its command runs, and one block when it
    is final; the `classic` screen shows it as the Ink screen does.

  - **Anchored to a node.** A transcript view that names a node (`anchor`) stays where every
    transcript view is: live in the footer, in the order the runtime holds the views, and written
    to the scrollback by the same triggers. It is not moved under the node's card, which is a line
    written once when its event happened and cannot be added to. When this terminal has drawn the
    card of that node (a sub-agent's, or the node of an extension's own kind), the view has one
    more dim row above its frame, `↳ <card title>`, in the footer and in the block written to the
    scrollback, cut to 60 cells or the screen's width if that is less. A view anchored to a node
    this terminal has no card for (the main agent, a task, a node that does not exist, a card
    forgotten) is drawn as a view with no anchor. The terminal remembers the titles of the cards it
    draws, 500 at most (`MAX_NODE_TITLES`; the card heard longest ago is forgotten first), and
    those of a resumed conversation's replay as well; a card heard after the view gives the view
    its row from the next draw. The title is the backend's or the model's text and is shown as one
    line, its control, bidirectional and look-alike characters as visible codes. The row names the
    card the extension anchored to, not an owner: the extension chose the anchor and may name any
    node, and the row shows that card's own title.
  - **Status.** A view on the status surface is not drawn in the footer and never written to the
    scrollback: it is one segment of the status line, `⬡ <extension>: <text>`, in the dim tone
    and no other, after the branch, the last of the line and so the first to be left out when the
    screen is too narrow (a view left out adds no `…`: the line is then exactly the line without
    views). The text is the view's own text (a stack of texts is joined with spaces), shown as one line with
    its odd characters as visible codes, the status line's separator `·` in it replaced by `∙` so
    it cannot draw a boundary of its own, and cut with `…` to 24 cells on a screen under 60
    columns, 40 under 120 and 60 from there (`STATUS_VIEW_CELLS`). The extension's name is never
    cut: when it leaves no room for the text the segment is the name alone, and when `⬡ <name>:`
    alone does not fit those cells (a name may be 128 characters) the segment is not shown at
    all, as a name cut short could be read as another's. The harness's own segments are fitted as
    they would be with no views, and a view segment gets what is left of the line: whole when it
    fits, else cut with `…` to the room (never more than the cells above), shown only if its
    `⬡ <name>: ` and at least 4 cells of text (the `…` counted, `MIN_VIEW_TEXT_CELLS`) fit, and
    not shown otherwise. So a view never takes the room of the state, the model, the context or
    the mode, and a line where no view shows is byte for byte the line without views. At
    most four status views are drawn (`STATUS_VIEWS_MAX`), the first four in the runtime's order;
    the rest stay in the runtime. A change is drawn on the same 100 ms timer as the footer. A view that holds no
    text the terminal can make (a hostile tree) has no segment, and the first such failure is the
    line `✗ a view could not be drawn: <reason>`.
  - **Notifications.** The newest notification the extensions have live is the flash of the status
    line: `⬡ <extension>: <title> — <text>` in the dim tone, after every segment of the harness
    (the state, how long, the stop hint, the step, the model, the context, the mode, the cost, the
    branch) and before the status views, with ` +N` when N more are live, cut to 30, 50 or 70
    cells by the same width classes (`FLASH_CELLS`; the count and the name are never cut). A
    flash ranks below the harness's own segments and is fitted like a status view: it takes the
    room they leave, its title and text cut with `…` to it when they do not fit whole, shown
    only if `⬡ <name>: `, at least 4 cells of text and the count fit (and with no `…` marker
    when it is left out), so on a narrow screen it is the first to go. Views are added in order
    (the flash first, then the status views) and the first that cannot be shown ends the row, so a
    later one is not shown either, even if it would fit. A flash whose
    `⬡ <name>:` and count alone do not fit its cells is not shown at all.
    "Newest" is the one placed last (`placedAt`), not the one updated last. It lasts as long as
    the view: the backend removes a notification when its
    `ttl` runs out (10 s from `ui.notify`), the flash goes with it and the one before it shows
    again if it is live; the terminal keeps no time of its own, writes nothing to the scrollback
    when it goes and never rings the bell. A notification put with no `ttl` stays until its
    owner removes it. One that came and went between two draws is never drawn.
  - **Panels, with `/views`.** A view on the panel surface is not drawn as it changes. `/views`
    lists the panels the extensions have open, one line each, numbered in the order they were put:

    ```
    Panels (2):
     1. ⬡ build — Build progress [build]
     2. ⬡ notes — Reading list [list]
    /views <n>, /views <key> or /views <extension>/<key> draws one.
    ```

    The owner, title and key are the extension's and are shown as one line, cut (the line to 100
    cells before the key, the key to 40), and at most 50 are listed, then `… N more` (those are
    still drawn by number). `/views <n>`, `/views <key>` and `/views <extension>/<key>` draw one
    panel as a block, as a view written to the scrollback is (up to 200 rows, then
    `… N more rows`), as it is now, with one dim line under it saying so: it is not followed, and
    drawing it again shows its new state. The numbers are positions in the list at that time and
    shift when a panel closes; a key is steady, and `<extension>/<key>` tells apart two
    extensions' panels of one key. `<extension>` is the extension's name, and `harness` is the
    harness's own panels and an extension named `harness` (the list shows that one as
    `extension harness`); when both have the key it is ambiguous. `/views <n>` always works.
    A number that is no position in the list is tried as a key, so `/views 99` draws the panel
    whose key is `99`; a position wins over a key that is the same number.

    Without a panel `/views` says `No panels.`. A number or key that names none is one line
    (`No panel 3 (2 panels). /views lists them.`, `No panel "x". /views lists them.`), and a key
    two panels share says to use the number (and `<extension>/<key>` when their owners differ).
    More than one argument is refused. The panels are the runtime's: after a lost feed the list is
    what it last held, and the list and a drawn panel end with a dim line,
    `(the views feed was lost: this may be out of date)`.

  - **Two terminals** on one conversation show the same live views and, for a view removed by the
    extension, write the same text. Writing a quiet view and writing at the end of a run are each
    terminal's own, so two terminals can write a view that changes at that moment at different
    revisions. The status segments, the flash and the panels are a function of the views channel
    alone and read the same on both; the label of an anchored view depends on the cards each
    terminal has drawn, so one terminal can show it and the other not (one that attached later,
    or forgot the card).
  - **The `⬡ <extension>: <text>` line** of an `extension_event` is drawn as before; it is not the
    view.
  - **The `classic` screen** (`SHEAVLY_TUI=classic`) draws the same views through the same footer,
    with the same placing, writing, `(updated N times)`, status segments, flash and `/views` as
    the Ink screen. Its footer is one component between the reply being written and the
    approval, cut at every draw to the exact width the screen gives it (a row wider than the
    terminal would make the screen fail, and the screen draws again by itself when the terminal is
    resized), and its status line takes the segments of the status views and the flash after
    its own, which are fitted as they would be without views. A conversation with no views draws
    exactly what it did before. What is live is written when the run ends and when the screen is
    left, as in the Ink one.
  - **The plain line chat** (`SHEAVLY_PLAIN=1`, or when input or output is not a terminal) has no
    footer and no status line, so it prints each view once, when it is final (the extension
    removes it, it has not changed for 10 s, the run ends or the chat is left), as the view's text
    form (`viewTextOf`, drawn by `drawViewsAsText`) under its attribution label, with no
    styling and no wrapping, with `(updated N times)` when it changed, never an intermediate
    state. Every row of the text, the first too, gets two spaces (`VIEW_BODY_INDENT`) before the
    indent the text form gives it (a line after the first of a text has two of its own, a nested
    list more), so the first row of a text is at two columns and a later one at four or more. The
    label is the only row of a view at column 0, and a view cannot pass for a prompt, a reply or a
    notice of the chat. The protocol's `viewText` has already removed the controls, escape
    sequences, bidi and invisible characters of a text, and a carriage return drops what precedes
    it on its line, so those are gone and not shown as codes; what is printed has no escape in it.
    A status view and a notification are printed as blocks like any other, since nothing else
    shows them. `/views` lists the panels and draws one as the same text. A reply that is
    streaming is never split: a block, and what `/views` says, starts on a line of its own. A
    block never starts after the prompt either: on a terminal the prompt is cleared for it and
    drawn again, with what was typed, after it; where output is not a terminal the block starts
    on the line after the prompt. That holds when the chat is left too (`/exit`, the first
    Ctrl+C), although the input has closed: the prompt is cleared and not drawn again. A block that
    ends the line of a reply is followed by no prompt, as the reply goes on below it. A views
    feed that is lost is the same one line, `✗ lost the views: <reason>`, and a backend with no
    views channel says nothing. A forced quit (a second Ctrl+C, or a hangup or terminate signal,
    which detach the chat and end the process) abandons the views: what they still owe is not
    printed, even if the input ends after it. Only leaving normally prints it.
  - **`follow`** shows only the views anchored to the followed node (`target.node`): a view
    anchored to another node, and a view with no anchor, is ignored, not drawn and not written.
    A view whose anchor moves to another node reads as removed, so its last state is written.
    It announces no optional surface, so a status or panel view anchored to that node is drawn as
    a transcript view, in the footer and then in the scrollback, and is not lost. Each view is
    written once, as in the chat, when the extension removes it, when it has not changed for
    10 s, at the end of each run of the followed agent, when the followed agent ends (before the
    line `sub-agent ended: <state>`) and when the user leaves. A views feed that is lost is one
    line, `✗ lost the views: <reason>`, and leaves the exit code as it was; a backend with no
    views channel says nothing. `follow` reads the views channel as well as the tree, the usage
    and the agent's channel, and nothing else.
  - **When the views cannot be followed.** A backend without a views channel shows no views and
    says nothing. A views feed that is lost, at the start or later (the conversation closed, too
    many resyncs, a lost stream), is one line, `✗ lost the views: <reason>`, once for the chat: the
    reason is the backend's own words, so it is cut to 200 characters, its line breaks and tabs
    become spaces and its control characters are shown as codes. What is live stays in
    the footer, to be written when it is quiet for 10 s, when the run ends or when the chat is
    left; the status segments and the flash leave the status line, as nothing would remove them.
    No more views arrive after a loss, whatever happens to the screen (a resize across a width
    class makes a new runtime on the same feed, which stays empty and says nothing more); the chat
    is left and opened again to follow the views again.
- **React and Ink draw the screen.** Completed lines are committed once with Ink's static output;
  the bounded live footer shows activity, elapsed time and `Ctrl+C to stop` while working.
  While a tool runs it also names the step and how long that step has run
  (`⠹ working · 41s · Ctrl+C to stop · ⏺ Run the tests 12s`), counting up with the spinner; with
  several tools at once it says how many and times the oldest. It follows the loop's
  `tool_call_started` and `tool_result` events (or a tool item's start and completion, in the item
  form) and is cut from the end first (see the order below). A printed `⏺` line is in the scrollback and is never rewritten: only the footer is live.
  While the main session's provider signals reasoning (`reasoning_activity`), the Ink footer and
  the classic status line say `thinking...` instead of `working`, without printing any reasoning.
  A provider with no signal keeps `working`, a sub-agent's reasoning is ignored, and `waiting for
you` keeps its own words.
  When the model call cannot reach its provider the run does not fail: the transcript says so
  (`model_connection`). `… Reconnecting… no internet connection, waiting for it to come back`
  is written once while this machine is offline, however long the wait (the backend's
  `MODEL_OFFLINE_TIMEOUT_MS`, an hour of time awake by default, so a sleeping computer picks the
  work up when it wakes), `… The model provider is not responding, retrying (2/3)` is written
  for each retry of a provider that is down while the internet is up (a failure the user should
  look into), and `✓ Reconnected` ends either. The plain log (demo, workbook, replay) also gives
  the provider's error text, as one plain line.
  The classic screen shows no step, and neither does the plain line chat. The editor and approval state machine are shared with the previous renderer, selected with
  `SHEAVLY_TUI=classic`. `NO_COLOR` removes styling from React's conversation, editor and live footer (the status line keeps its words and markers, `● ready`, `⠹ working`); the variable counts as set even when empty (no-color.org says it must be non-empty, the repo does not follow that). No alternate
  screen or mouse capture is used. Static history is not replayed on resize: the terminal owns
  its reflow, while the footer is laid out again at the new size. When the terminal narrows, one
  that reflows wraps each footer row wider than the new width into more rows than Ink counts to
  erase, which left copies of the footer above the new one. The view therefore moves the caret
  over the rows the reflow added (or, with no caret, as in an approval, erases the reflowed
  footer itself) before Ink erases (`react-screen/reflow.utils.ts`). It never moves over more
  rows than the footer itself occupies at the new width, so it cannot reach history above the
  footer, but it assumes the terminal reflows, and one that clips instead would lose the rows the
  reflow would have added. It therefore runs only where the terminal is known to reflow: `TMUX`,
  `KITTY_WINDOW_ID`, `VTE_VERSION` (GNOME Terminal and other VTE terminals), `ALACRITTY_WINDOW_ID`,
  `WEZTERM_PANE` set, or `TERM_PROGRAM=iTerm.app`. `SHEAVLY_RESIZE_RESCUE=1` forces it on and
  `SHEAVLY_RESIZE_RESCUE=0` off; any other value (`true`, ` 1`, an empty or garbage text) is
  ignored, as if unset, and the allowlist above decides. Anywhere else Ink alone handles a
  resize, as before (and may leave copies of the footer in the scrollback on a terminal that
  reflows). Only tmux was checked in a real terminal; the others are listed from how those
  terminals are documented to behave.
  Limit: a footer so tall that the reflow pushes its top rows into the scrollback leaves part of
  the old footer there, out of any cursor's reach. The visible screen is clean, and no history
  row was lost or shown twice in the cases below. Seen in tmux with 30 rows: an idle footer
  taken 80 → 50 → 80 → 20 → 120 → 5 → 80 columns left no extra copy until the 5-column step; after
  it, and back at 80, leftover rule and status rows stay between the old footer and the live one
  (at 5 columns the reflowed footer is about 67 rows, taller than the screen). With an approval
  open, narrowing to 20 columns leaves partial copies of the approval prompt (its title, status
  line, hint and wrapped command rows) in the scrollback above the live one. An editor holding
  about ten wrapped lines, narrowed from 80 to 20 columns, was once seen to leave copies of the
  footer; a later check did not run that case again, so it is unconfirmed.
  The root development command explicitly loads the terminal's JSX config; its backend subprocess
  resolves its own workspace config rather than inheriting the terminal's `tsx` config path.
  The hardware caret is committed with the current editor frame, including wide characters and
  wrapped input, so typing does not leave the cursor on the previous character.
  Screen rendering follows the output's TTY status even when `CI` is set; piped output remains
  non-interactive and does not receive screen redraw or caret controls.
- **Reduced motion is a global user preference.** Run `npm run dev:terminal -- --setup`, choose
  **Terminal settings** in the profile menu, then **Reduced motion**. No profile needs to exist
  to configure it. The React working
  indicator uses a static `●`; prompt and tool times still update once per second, and state
  changes and `Ctrl+C to stop` remain visible. **Animated** restores the spinner (the default).
  The setting is `terminal.reducedMotion` in `~/.sheavly/config.json`, saved through the backend
  API, not an environment variable. It applies to all profiles when a chat opens, including
  `--resume`; the terminal reads it from `GET /setup`.
  Classic and plain chat are already static; streamed replies still arrive normally.
  The real terminal adapter suppresses erase-scrollback controls from the classic renderer,
  including sequences split across writes. A viewport redraw never clears earlier scrollback.
- **The terminal bell is opt-in and global.** In `--setup`, choose **Terminal settings**, then
  turn **Terminal bell** on. `terminal.bell` in `~/.sheavly/config.json` defaults to false and
  applies when the chat opens. It sends BEL directly to the terminal once for a backend-confirmed
  completed reply, a new approval request, or each tool reaching five seconds. Repeated status
  updates do not ring again; a finished tool cancels its timer. Errors, interrupted replies and
  chat commands do not produce a completion bell. Stopping a prompt cancels pending tool alerts,
  and closing the chat silences it. React and classic screens both support it, independently of
  reduced motion and `NO_COLOR`; plain mode, piped output, the demo and workbook stay silent.
  Whether BEL makes a sound, flashes or is ignored depends on your terminal's own bell settings.
- **Context usage and estimated cost stay in the status line.** React and classic screens show
  `context 142.5k / 300k (48%)`: the main agent's latest reported input plus output, against
  its configured context window. This is a last-call measurement, not a live count of streamed
  output or newly added tool results. Cache tokens are already included in input; output includes
  reported reasoning. Sub-agent calls never add to the main context count. The line shows the
  usage the backend counts (the conversation's usage channel, followed from when the chat opens),
  replaced at each change and never added up by the terminal. A resumed conversation shows the
  last measurement of its earlier main agent until the new one makes a call, and a conversation
  that has made no call shows `context 0 / 1M (0%) · cache 0`: the window is the one the backend
  will use (its override, the model's own or the default), known before the first call, and no
  call has read anything from the prompt cache; without a window it shows `context 0 · cache 0`. After a call the window is the one that call reported, and a model switch
  before the first call changes it at once. Missing usage clears the count to `?` instead of keeping a stale
  value, and so does usage that has not arrived, a call that reported none and an older
  conversation whose earlier calls the backend did not count. Cost remains cumulative across all sessions, including
  costs recorded with the rates used then. A conversation kept before the backend counted usage
  per node shows no cost, since what it used before is not counted (its total says so).
  Unknown or incomplete cost is omitted. Known costs have
  a `~` estimate marker and are in USD. The backend accepts optional model `pricing` with `input`,
  `output`, `cacheRead` and `cacheWrite` rates per million tokens, through the model API or its JSON
  file. Rates are not fetched automatically and the setup form preserves, but does not edit them.
  The setup form does ask for a model's context size, "300k" or "1M", when a model is added or
  edited, starting on its current size or 300k. A model whose size is another (given by its file
  or host) shows it as an extra first choice (`128k`; a size that is not a whole number of
  thousands by its exact count), and keeps it unless changed. It is what
  the agent is told it has, for cost, not a limit on the provider (see the backend's model API).
  The status line is built from segments, each with a priority, and fits the screen's width by
  dropping whole segments, never by cutting through a word: when anything is dropped the line ends
  with one ` …` (parts of the harness only: a view left out never adds it). The segments come in this order of importance and the line shows them in it:
  the state word and spinner (never dropped), the elapsed time, the stop hint and the running
  step (while a step runs: the hint reads before the step, so a long step name never pushes it
  out), `mode: allow all`, the model, the context fill (its own short segment,
  `context 4.4k / 200k (2%)`), the permission mode (when it is not `allow all`), the cache figure
  and the cost (one segment, `cache 0 · ~$0.4200`; the cache alone when no cost is known), the
  effort, what runs in the background and the branch. `mode: allow all` (in the error colour,
  since it asks about nothing) is a safety signal and is never dropped. The line stops at the
  first segment that does not fit and drops everything after it, so a lower item never shows
  while a higher one is missing: the context fill is kept over the cost, and the permission mode
  over the cost. How much fits depends on the width and on the length of the model's name and of
  the step, so no width is promised. The `…` at the end says something went. The line never
  exceeds the width: when even the state word and `mode: allow all` do not fit, they shrink in
  this order, each time ending with `…`: the state word to its icon (`● · mode: allow all …`),
  then `mode: allow all` to `allow all`, then the state goes and `allow all` stands alone, then
  `allow all` becomes `ALL!` (red, the shortest form that still reads as everything allowed).
  `ALL!` is 4 columns wide, and from 4 columns up it is always shown whole: where the `…` after
  it no longer fits, the `…` is left out, because the safety signal wins over the marker. Below
  4 columns what is left is cut with `…` (`AL…`, `A…`, `…`): there is no form of `ALL!` that
  fits, so no `!` shows. The classic screen fits the same way (it has no spinner, time, stop hint
  or step).
- **A failed model run is not a completed reply.** A failed run ends with the main session's
  `done` carrying reason `failed`, after `run_failed`, and the chat reports the message as failed.
  A stopped message is reported `interrupted`, and a run still going when the conversation's
  feed is lost for good is `failed`. Partial text stays visible and the chat remains
  available; the original exception is in the backend log.
- **The approval shows the command once, as typed, and says what the parser made of it only
  when that differs.** The question (`Run this command?`, or `<agent> (sub-agent) wants to run
this command?`) is its own row, so its `?` is not read as part of the command. The command
  follows on rows of its own, as typed with its quotes (`  $ node -e "…"`), wrapped under its
  start. Under it, each concern about the command (its argument is the parsed argv of a step)
  says why the request is asked: its reason alone only when the typed line has nothing that
  affects how it is split (single ASCII spaces, no quote, backslash, `$`, parentheses, braces,
  `; & | < >`, `* ? [`, `~`, `#`, or a word starting with `=`) and so is its parsed form, and
  `runs as: <the parsed words>` with the reason under it in every other case. A concern that is
  not about the command (the folder it runs in, a cut command) is `<argument>: <reason>` on one
  row, as before. Both are escaped as below.
- **A complete approval preview must fit.** If the React footer cannot show the command,
  concerns and permission hints together, confirmation is disabled. Enlarge the terminal to
  review it or press `Esc` to skip; a clipped preview never grants permission. The row that says
  so is cut by whole words, never mid-word: `Preview does not fit. Enlarge terminal or Esc to
skip.`, then shorter sentences as the width narrows, the narrowest ending with `…` and keeping
  `Esc`. With two rows or fewer there is no row under the status line, so the message takes the
  place of the status line until the terminal is taller or the approval is skipped.
  Commands, concerns and grant hints render controls and direction overrides as visible escapes,
  not executable terminal sequences. Literal backslashes are escaped too, so `\n` text is distinct
  from an actual newline. The original backend request is never modified.
  Streamed replies, tool-start text, errors and sub-agent labels are also escaped before trusted
  styling is applied, so a control sequence cannot execute before its approval appears. File-link
  labels and diff/error text receive the same protection. Backend history and tool arguments stay
  unchanged; reply newlines, tabs and Markdown still render normally.
- **The reply is drawn as Markdown, a block at a time.** Emphasis, inline code, headings, links,
  lists, quotes, tables and fenced code are drawn as styled terminal text, wrapped to the
  screen's width. A block (a paragraph, a list, a table) is drawn once it is complete, at a
  blank line, because a later line can change how the ones above it look. Until then its raw text
  shows in the live area. A fenced code block is the exception: its lines are drawn as they
  arrive, so a long one doesn't wait for its closing fence, and only the line being written shows
  raw. A code block is drawn as a block, not as the text that wrote it: a dim rule with the
  language (`── ts ──────────`, up to 32 columns and never wider than the screen, the language
  cut at 20 or shorter on a narrow screen, left out where no column is left, and shown as
  visible `\u…` codes if it holds control characters) where the opening
  fence was, then each line of code indented by two plain spaces (`  const a = 1;`). The
  gutter is spaces, not a frame glyph, by the owner's choice: text copied from the terminal
  carries nothing but the spaces before the code. The cost is that under
  `NO_COLOR`, where nothing is dim, the rule line above the block is the block's only frame
  (`FENCE_GAP` in `markdown/markdown.constants.ts` is the one place to change the spaces).
  **Code blocks in replies have no line numbers**, whatever their length, and nothing is held
  back: every line of code is drawn, with its gutter, highlighted by the language and cut at the
  width, the moment the line is complete, and only the line still being written shows raw in the
  live area. Line numbers are kept where the range is known and real: a file read (the
  `read_file` preview and `/output`, below). A line wider than the screen
  leaves is cut with `…` (by display width: never through an escape code, a surrogate pair or a
  wide character, and any style the cut leaves open is closed), never wrapped under the indent, so
  a block is never wider than the terminal. A tab is drawn as two spaces. There is no closing
  rule or fence: the block ends where the indent does, and a closing rule would cost a row and be
  wrong where a tool call pauses a block, which is drawn closed and reopened by the next text
  (with a new rule). No raw fence line (the three backticks) is
  ever printed, with colour or without it. A fence arriving in pieces is drawn once. A fence
  nested in a list or a quote is drawn by the Markdown library (its rule, its indent, its
  wrapping; no gutter), with the same colouring and escaping.
  Every line of code is escaped (controls, escape codes, C1 and bidirectional controls are shown
  as `\u…` codes, a lone surrogate is replaced), whatever its language, before it is read for
  colour, so the colour codes are the only escape codes in what is drawn.
  Code tagged `ts` or `typescript`, `tsx`, `js`, `javascript`, `jsx`, `mjs`, `cjs` or `node`,
  `css`, `scss` or `less`, `json` or `jsonc`, `sh`, `python`, `go` or `rust` (and their usual
  aliases) is coloured; others stay plain. TypeScript and JavaScript are read the most closely:
  keywords of both (bold), strings with their escapes, template literals with nested `${}` over
  several lines, regular expressions (told from a division by the token before the `/`), numbers
  (hex, binary, octal, bigint, separators, exponents), comments (line, block, JSDoc), decorators,
  optional chaining and `??` (plain code), JSX and TSX tags with their attributes, string and
  `{}` values and children text (not read as code). A type is underlined where the reader can
  tell: the name after `class`, `extends`, and in TypeScript `type`, `interface`, `enum`,
  `namespace` and `implements`; a built-in type name (`string`, `number`, `unknown`...) after `:`,
  `|`, `&`, `<` or `as`; and any capitalised name with a lower-case letter (`Promise`, not
  `MAX_DELAY`) that is not a property after a dot. Not read: the type after a `,` in a generic
  list (`Record<string, number>` underlines `Record` only), one-letter type parameters (`T`), a
  JSX tag where a comparison is possible (`a <b` is a comparison; a TSX generic arrow `<T,>`
  is read as a tag). CSS reads selectors (class, id, element, pseudo class and element,
  attribute), properties, values, numbers with their unit, hex colours, at-rules, custom
  properties and `var()`, `!important`, strings, `url()` and comments. SCSS and Less are best
  effort: nesting and `&`, `$var` and `@var`, and `//` comments are read; interpolation, maps,
  mixins and guards are only coloured where they look like CSS. JSON is strict (no comments;
  `jsonc` has them) and shows a key apart from a string value.
  The colouring reads tokens, not grammar, so it can be wrong on unusual syntax. Nothing is
  reformatted: only how the code is drawn changes. No part of the code is told apart by colour
  alone: keywords, tags and at-rules are bold, comments italic, types and CSS selectors
  underlined, strings and regular expressions are told by their quotes and slashes, numbers by
  their digits, and decorators, variables and properties by their `@`, `$`, `--` or the `:`
  after them. Reading is bounded: at most 2,000 characters of a line are read for colour and
  at most 50,000 of a block (lines past that are drawn plain and still escaped); a code block's
  row keeps no more than 2,000 characters of a line, and the rest is not drawn (a row is cut to
  the screen's width anyway). Every scanner step takes at least one character, the work on a
  line is linear in its length (a test counts the characters examined, including CSS with a `(`
  that never closes), and a template or JSX nesting deeper than 12 levels is not followed. With
  `NO_COLOR` (React screen) no styling is added, the gutter, the numbers and the `…` are plain
  text, and inline code and strike-through are written out between backticks and `~~`, and a heading keeps its `#`s (`# Title`, `## Section`: a level is told by how many there
  are, where bold and underline are gone); a one-line setext heading (`Title` over `=====` or
  `-----`) becomes `# Title` or `## Title`, and one that is part of a longer paragraph, a list or
  a quote stays as the library draws it. Fences are read as CommonMark does: a backtick fence's
  info text holds no backtick (so ` ```a``` b ` is inline code), and a fence closes with its
  own marker, at least as long, and nothing after it but spaces. A NUL in the text is shown as
  `\u0000`: the library's own end-of-block marker is a NUL, which is how a code block's closing
  fence is left out. Bold and italic stay unmarked there: the library
  draws a table's header and a quote's text with the same styles, and a marker would break
  their widths. A heading inside a list or a quote is not rewritten and shows as plain text. A table wider than the terminal wraps inside its cells, breaking a word that is longer
  than its column; when the columns can't fit at all, it shows as its wrapped source. The demo,
  the workbook and line mode keep the reply as written.
- **The conversation reads as a conversation.** Column 0 is the conversation: each message you
  send is shown after a `›`, and the agent's words after a marker (`▎`, the one constant
  `AGENT_MARK`: bold, in the terminal's own colour, so no accent colour and nothing that
  `NO_COLOR` removes). The marker starts the first line of prose of each reply and of its
  continuation after a step interrupted it; the rest of the reply is not indented (a code block keeps its
  two-space gutter, and a block that is interrupted and carried on is not marked again, so
  copying a reply or code stays clean), and prose is wrapped two columns narrower so the marked
  line is no wider than the screen. Only a paragraph or a heading takes it, so the first thing
  the agent says after your message never reads as harness output: a heading (`#`s, or a title
  over `===` or `---`) is one row, so the marker cannot misalign anything, and a heading that wraps
  continues at column 0 like prose. A reply that opens with a table, a list, a quote, a rule or a
  code block has no marker on that block (its rows must stay aligned with each other), and the
  marker goes on the next paragraph or heading after it; a reply made only of those has no
  marker, and a heading in the middle of a reply is not marked. With no styling (`NO_COLOR`,
  `SHEAVLY_PLAIN`) a heading keeps its `#`s after the marker (`▎ # Release notes`), so a copy
  carries the same text as a paragraph's and a level is still told by how many there are. The
  block's kind is read from its source (its first line and the one under it), not from the
  rendered rows. `▎` is East Asian Ambiguous width:
  drawn one column wide in common terminals and two in some CJK-locale ones, where the marked
  row is one column wider than the screen (the arithmetic assumes one).
  **Exactly one blank row sits between a reply and whatever follows it, and one before a reply
  that follows something else**: a step, a notice, the next reply after a step that interrupted
  it, a row that comes in a later run (a background task that finished), and the status line when
  the run ends. The transcript sink owns it (the `Renderer`'s own gap is the same row and is not
  added to): a reply that ends with a blank line, a trailing newline or a code block is not
  doubled. The blank under the last reply of a run is written when the run ends, into the
  transcript and not the status line, so it is drawn once, never lost or doubled on a redraw.
  Every run that ends with a reply gets it: one you started, the first one, a queued message's,
  one that failed with the reply as its last row, the run a finished background task woke (it is
  not a message of yours, so it closes no turn and carries no end mark), a run attached to or
  replayed on `--resume`, and a followed sub-agent's runs, woken or not. A run's end under a
  message's turn carries the turn's end mark for a terminal that reads OSC 133. A run that ends
  with a step or a notice (including the line that says a `/stop` stopped it, which has the one
  blank above it) gets no blank of its own. The next message you send then opens with that row
  instead of adding its own, so the space before your `›` is the same one blank as before.
  Everything the harness says is moved in two columns, so what the model said and what the
  harness did are told apart at a glance. A step is one
  dim line (`  ⏺ Run the tests  $ npm test`) and its result under it (`⎿ ✓ … · 0.3s`, in red when
  it failed, and `✗ exit 9 · 443 chars · 0.3s` for a command that exited non-zero: see
  "A command that did not succeed" below); the loop's bookkeeping (event counts, stop reasons, sub-agent ids) is left out.
  **One indentation scheme** draws every kind of step: a step line starts at column 2 (a tool's
  `⏺`, a sub-agent's `◆`, a finished task's `✓`, an extension's `⬡`; so do the `＋ … added context`
  notices, warnings, errors, steer lines, connection lines and the lines that say a run was
  stopped or hit a limit), and what it says about
  itself hangs under it with a `⎿` at column 4 (a tool's result, "running in background", a
  finished task's last line, a sub-agent's status). What sits under a detail (the
  `▸` of a change, a failure or an output, and an output's rows) starts at column 6, under the
  detail's text. A sub-agent deeper in the tree moves its lines two columns in for each level: a
  direct sub-agent of the main agent is at column 2, its own sub-agents at 4, and so on. The
  `/output`, `/errors` and `/changes` listings (and Ctrl+O's expansion) are harness text too, and
  are drawn at column 2, cut to the width less two. The screen does this in one place (the
  transcript sink, `HARNESS_INDENT_COLUMNS`) and hands the look the width less two
  (`harnessColumns`), and cuts any harness row still wider with `…`, so no harness row is wider
  than the screen at any width (at one column it may be only `…`; the marker's row is the
  exception above). The plain log, the plain
  line chat and `SHEAVLY_PLAIN=1` have no marker and keep their own, older indentation, byte for
  byte.
  **A sub-agent started in the background is two rows, not four.** `◆ Sleep 10 seconds · running as t1`
  stands for its start and for the step that launched it, and `◆ Sleep 10 seconds · completed t1 · 11.5s`
  with the task's last line (`⎿ done`) under it for its end and its task's finish (both rows
  carry the task's id, so sub-agents with one title can be told apart). The rows are
  paired by ids the feed carries: the card names the call that started it (`spawnedBy`), the
  launching step names that call and its task, and the task's finish names the task. A start
  card waits for its step and a `completed` card for its task's finish (a task finishing first is
  drawn at once, and the card then says nothing more); whatever is still waiting when the run
  ends is drawn as the feed told it. Nothing the person could not get otherwise is left out:
  a sub-agent that failed or was interrupted, and a task that did not finish with exit 0, keep
  their own rows (`◆ worker failed`, `✗ t1 failed · exit 1 …`) in the error colour and words, and
  a step that launched something no card waits for (a background command) keeps its step and its
  `↻ running in background` row. The plain log keeps all four.
  Output-limit recovery continues seamlessly, without an activity line, warning or reply break.
  The backend still emits structured recovery notices for other UIs to render as they choose.
  Exhausting an explicitly configured recovery limit warns that the reply is incomplete; a context-limit warning instead asks
  you to reduce the conversation or start a new one. Turn limits and stopped runs are also said. The
  demo and the workbook keep the complete plain log, which their saved runs and checks read.
- **Colours are roles, and a theme says which colour each one is.** Nothing in the chat asks for
  "red" or "cyan": it asks for `text.secondary` (what can be skipped: ids, hints, borders),
  `text.accent` (what can be acted on: a link, the option about to be chosen in an approval or a
  menu), `status.success`, `status.error`, `status.warning`, `diff.added`, `diff.removed`,
  `code.string`, `code.number`, `code.inline` (a name in a reply's prose that is code) or
  `identity.agent` and `identity.extension` (who a step belongs to: the `◆` of a sub-agent, the
  `⬡` of an extension). Each meaning has its own role, so **cyan means one thing, what you can
  act on**; a tool step's `⏺`, the `›` of your message and a code keyword are only bold, and a
  running extension is the word `running`, not a colour. A theme is data, one terminal colour per role, in `theme/theme.constants.ts`; the colours are
  the terminal's own named ones (never hex), so the user's terminal theme still decides how they
  look. `SHEAVLY_THEME` picks one when the screen starts:
  - `default`: green, red and yellow for how things went, cyan for what can be acted on, gray for
    what can be skipped, magenta for a sub-agent, blue for an extension, yellow for inline code.
  - `colorblind`: for red-green colour blindness. Success and added are bright blue, error and
    removed are yellow, warning is magenta, and strings and numbers in code are bright blue and
    magenta, so no pair that has to be told apart is red against green. Inline code is bright
    blue; a sub-agent's `◆` is magenta and an extension's `⬡` blue, which here repeat the colours
    of warning and success, so their glyphs and words (`completed`, `✓`) carry the difference.

  A name that is no theme stops the chat with the ones there are, instead of picking one for you.
  Colour is never the only sign: a result carries `✓` or `✗`, a diff line `+` or `-`, a limit `⚠`,
  and every theme says the same words. `NO_COLOR` still removes all styling, whatever the theme.
  The theme reaches the working indicator, the status line, the steps, `/changes`, `/errors`,
  Markdown and the editor's menus; the demo and the workbook log have no colour to choose.
  Not yet: whether gray reads on a light background, and a theme set from a profile rather than
  the environment.

- **A file change shows as one collapsed line, and expands when you ask.** Under the result of
  `write_file`, `edit_file` and `delete_file` the chat prints `▸ +2 −1 · /changes 3`: the lines
  added and removed, and the number of the change. A created file says `· new file` after the
  counts and a deleted one `· deleted`. Finished lines live in the terminal's scrollback, which a
  program can't rewrite, so a diff is never expanded in place: asking prints it again, in full,
  below. Every change the chat made is kept, numbered from 1 in the order made, and shown with:
  - `/changes` lists the files changed, each once, with what all its changes came to and which
    changes they were (`src/a.ts  +12 −3  #1 #3`, `new` for a created file and `deleted` for one
    removed).
  - `/changes #3` (or `3`) shows that one change; `/changes src/a.ts` (or the end of the path)
    shows the file's total, from before its first change to after its last; `/changes all` shows
    every file's total.
  - Ctrl+O shows the newest collapsed line in full, whatever else is on screen: the latest
    change's diff, or the latest failure's message or step output if that came after it.

  A diff has two lines of context, a line number, and `+`/`-` in green and red; the stretch
  between two changes folds into `⋯ N unchanged lines`, a new file is all `+` and a deleted one
  all `-`. It ends with `… N more changed lines` after 500 rows. A line wider than the screen is
  cut with `…`, so it never wraps away from its number, and terminal escapes in the file's text
  are dropped. A rewrite too large to compare shows only how many lines it covers. Only the
  changes the terminal has seen are kept: a conversation resumed with `--resume` has the ones its
  replay draws and the ones made after it opened. Every change keeps its number, path and counts for the whole
  session, but the files' text is kept only up to 8 million characters across changes (at most
  about 16 MB: a JavaScript string takes one or two bytes a character). Past that the oldest
  changes lose their text first and `/changes #<n>` shows their header and `text no longer
kept`. A file whose first change lost its text has no net change to show: `/changes <file>`
  shows `text no longer kept` where its total would be, and the list adds up the counts of its
  changes instead, so a file changed back and forth shows more than its net difference. The
  newest change always keeps its text, even when it alone is over the budget. The plain log leaves file changes out; the plain line chat has
  `/changes` too, as text.

- **A failed step shows its first line, and the rest when you ask.** A tool that failed prints
  `✗` and the first line of its message, cut at 100 characters. When the message says more (more
  lines, or a first line that was cut), a collapsed `▸ 12 more lines · /errors 2` goes under it
  (the count is the lines the message holds beyond the first; `full message` when only the first
  line was cut). Every marker of this kind is true: it appears only when rows were left out of
  what the entry holds, never when the rows shown are all of it. As with changes, it is shown again below, never expanded in place. `/errors` lists the failures
  kept, numbered from 1, each with its step and first line; `/errors #2` (or `2`) shows that one's
  whole message without escape codes. A message over 100 lines shows its first 30 and last 70,
  where a command says what it ran and what went wrong, and counts the lines between. A failure
  that is one short line has nothing more to show and keeps no number. The plain log and the plain
  line chat print failures as before; the line chat has `/errors` too, as text.

- **A command that did not succeed shows how it ended, not a check.**
  A foreground `run_command` result carries an outcome artifact the harness wrote
  (`@sheavly/protocol/tool-outcome`, read with `readToolOutcome`), never parsed from what the
  command printed: a command that prints `[exit code 0]` and exits 9 still shows exit 9. The
  outcome is trusted as much as the tool that returned it: any tool, an extension's included,
  may return a `tool_outcome`, and the first valid one in the result is used (an exit 0 first
  hides a later exit 5). An invalid one (an exit code that is NaN, a float, negative or above 4294967295) is ignored, and the result is drawn as before, with a check mark. A
  non-zero exit or a timeout draws the result with `✗` in the error colour and the status in
  words, so colour is not the only sign: `✗ exit 9 · 443 chars · 0.3s`, `✗ timed out · 443 chars ·
0.3s`, and `✗ no exit code · …` for a command a signal ended (the process had no code). The char
  count (of the whole text) and the preview rows of what it printed stay under it; exit 0 keeps the `✓`.
  The two lines the harness writes first in the result, `$ <command>` and `[exit code 9]` (or
  `[timed out]`), are not printed again under a failed command, in the rows or in `/errors`: the
  step's title above already says what ran and the row how it ended. They are dropped only when
  the result has the outcome, starts with exactly the echo of the call's own command (which may
  span lines) and the status line the outcome's ending is written as, so a command that prints
  `[exit code 0]` or `$ x` itself never loses a line; a result without an outcome, and a
  successful command (whose preview keeps both lines), are drawn as before. The failure is
  also kept like any other, whatever the command printed, even nothing: `/errors` lists it with
  its step and `exit 9` (or `timed out`, `no exit code`) as the first line, and
  `/errors #<n>` shows `exit 9` and what the command printed (the output tail, as the model read
  it, without its reference line and the two lines above), numbered with the other failures. The
  entry holds what the rows under the step hold, so nothing points at it: the rows carry their
  own `▸ 2 earlier lines · /output 5` when the tail cut some, and the number is in the `/errors`
  list. A result stored before the outcome existed has none and is drawn as it always was, with
  the check. The plain log and the plain line chat keep their one `✓`/`✗` line from the tool's own
  error flag only, so the same run prints byte for byte what it did.

- **A step's time leaves out the time you spent answering its approval.** The loop's
  `durationMs` of a tool call runs from its start to its result, so it counts the wait for an
  approval, and the stream carries no stamp for when the tool began to run. The chat measures
  that wait itself, on its own clock, from when it showed the approval to when your answer left
  (or the approval was gone: answered elsewhere, skipped, or the call given up), and draws
  `durationMs` less that wait (never below `0.0s`): a command you took 10 s to approve and that ran
  for 0.2 s shows `0.2s`. A call that needed no approval, or that a grant let run at once, shows
  its time as it is. Limit: the wait is the chat's, so it is a little longer than the backend's by
  the delivery of the approval, and an approval already waiting when the chat attached counts from
  the attach. The plain log, the demo, the workbook and a follower, which never ask the user,
  draw `durationMs` as it is. A backend that stamped the start of the run (an additive field of
  the `tool_call_started` event) would make this exact for every reader.

- **A command shows what it printed, a search what it found, and a file read its first lines, a few lines each.** Under the
  result of a shell command (`run_command`, `start_service`) the chat prints the last 4 lines of
  its output, dim and indented; when there are more, a marker above them says how many earlier
  lines were left out (`▸ 8 earlier lines · /output 2`). Under a `grep` it prints how many matches
  it found and in how many files (`12 matches in 4 files`, or `100+` when the tool cut its
  results), then the first 3 as `path:line`, dim, and the matched line after it
  (`src/retry.ts:12  const delay = base * 2 ** n;`: one row, trimmed, cut with `…`, read for colour
  by the extension of its path: `.ts .mts .cts .tsx .js .jsx .mjs .cjs .css .scss .less .json`;
  any other path shows the text plain) and `▸ 9 more matches · /output 3` (a search for files or
  counts shows paths or `path (count)`). The matched text is shown only when the `grep` artifact
  carries it (`GrepMatch.text` does; a stored run without it shows `path:line` alone). Under a
  `read_file` the chat prints the first 4 lines it read (`PREVIEW_READ_LINES`; `0` turns the
  preview off), each behind its real line number, dim, and two spaces (`  12  const a = 1;`, from
  the range the tool says it read), read for colour by the extension of its path, cut with `…` to
  the width, blank lines and indentation kept, and `▸ 8 more lines · /output 2` when the read
  covered more. A shell command's output is never read as code: it is not guessed from its text.
  At 60 columns the read preview costs five rows under a one-line step, which may be more than a
  reader who only wants to know a file was read needs; one constant turns it off. The one-line summary (`✓ 1960 chars · 8.2s`) stays. The
  rows are taken from what the tool returned to the model (the stored output, which the tool may
  already have cut), without the `Full output: output_ref=…` line (and the notes under it) the
  harness writes under a shell command's result for the model. When the result carries an outcome
  with an `outputRef`, exactly the line naming that id is removed, with the notes under it, only as
  the exact end of the result and only when the notes are the ones the harness writes for the
  state the line names: a line with another id, or any line when the outcome has no `outputRef`,
  is kept, so nothing a command prints can be taken for it. A result stored before the outcome
  existed has no such id, so it is recognised by its text: only in the result of `run_command` or
  `start_service`, only as the exact end of the result, with the same notes rule. Any other tool
  (a file read, a search) keeps every line it returned, and so does a line that starts the same
  earlier, differs in case, parentheses or spacing, ends in `\r` or is followed by a blank line.
  The `/output` text drops it too; the `N chars` count still counts the whole result, the
  reference line the preview hides included, so it is a little larger than what the rows show. Limit, for results stored
  before the outcome existed only: a command that printed a line shaped exactly like the
  harness's as its LAST line has that one line hidden from the preview and `/output` (the model
  still sees the whole result). Rows have escape codes dropped, every other control character shown as a visible
  `\uXXXX` code, a progress bar that redraws itself with `\r` reduced to its last state, runs of
  blank lines collapsed, and each row cut with `…` to the terminal's width. A search's rows are
  one line each whatever a file name holds: line breaks, tabs and other whitespace become a
  space, and other controls their `\uXXXX` code, so a path cannot start a row of its own. A
  match's text and a file's lines are one row each too, and every control character in them, an
  escape code included, is shown as its `\uXXXX` code before the text is read for colour (`/output`
  shows a kept file read with escape codes dropped). The `▸` marker is cut to the width as well. A search
  whose data is not the shape the tool declares (a stored run, a changed tool) shows only the
  summary line. A command that printed nothing, and any other tool, shows no rows. When rows were left out the whole output is kept,
  numbered from 1 in the order the steps ended, and shown with:
  - `/output` lists the outputs kept (at most the newest 50, each its newest 200,000 characters, counted before escape codes are dropped and starting at a
    line, so a very long output keeps slightly less),
    each with its step and number of lines. `/errors` and `/changes` list the same way: one entry
    is one row, never wider than the terminal: a multi-line title (a command with line breaks)
    squeezed to one line, each tab or other white space one space, and cut with `…`. On a narrow
    terminal the title is cut first, then the padding and the rest of the lead, and last the line
    count, so the number and the count stay as long as they can; under 4 columns the row is a
    single `…`. The full text is behind `/output #<n>`, `/errors #<n>` or `/changes #<n>`.
  - `/output #2` (or `2`) shows one: its first 30 lines and last 90, and counts the lines between.
    A file read is shown with the same gutter, real line numbers and colour as its preview (read
    over the whole file, so a comment that opens in the lines left out still colours the rest),
    without the tool's note and keeping its blank lines. A search's and a command's output are
    shown as text.
  - Ctrl+O shows the newest collapsed line in full: the latest output if it came after the latest
    change or failure.

  As with changes, an output is shown again below, never expanded in place. The plain log (demo,
  workbook, replay) and the plain line chat do not draw these rows (their text is read by saved
  runs and checks), so they keep no output to expand: the line chat's `/output` says there is
  none. `SHEAVLY_TUI=classic` draws the same rows as the React screen.

- **Links open, and a terminal can jump between your messages.** Two terminal features, both
  invisible where unsupported:
  - _Hyperlinks_ (OSC 8). A Markdown link in a reply is a link on its text, without the address
    printed after it, where the terminal opens them; elsewhere it reads `text (address)`. The
    file paths of `/changes` (the list and each diff's header) link to the file, a `file://` link
    under the workspace. Over SSH they stay text, since the link would name a path on the
    machine the terminal is on. Support is detected from the terminal (iTerm2, kitty, WezTerm,
    Ghostty, Windows Terminal, VS Code, Alacritty, Warp and others; tmux only if it forwards
    them; GNU screen never). `SHEAVLY_HYPERLINKS=1` or `0` overrides the detection. With
    `NO_COLOR` the React screen shows addresses, never hyperlinks, because it strips every
    escape sequence. A path in a tool step's line is not a link yet.
  - _Turn markers_ (OSC 133). The message you send is marked as a prompt (`A`, `B`), the row
    under it as where output starts (`C`), and the first row after the turn closes it with its
    status (`D;0`, or `D;1` when it failed; a stop is not a failure). Terminals that read them
    (iTerm2, kitty, WezTerm, Ghostty and others) can jump to the previous or next message and
    select a turn's output. Ink drops every escape sequence but styling and hyperlinks, so the
    React screen writes each marker as a private styling code and the stream to the terminal
    (`restoringMarks`) turns it into the real sequence. The last turn stays open until
    something is printed after it. There is no setting to turn them off; a terminal that doesn't
    know them ignores them. A line that is a command (`/help`, `/changes`) is not a turn.

- **A command you haven't allowed asks you.** It shows the command and why it asks, and the offered
  choices: run it once, allow it for this session when offered, always allow it (kept for this folder, [see permissions](../../backend/docs/api.md)),
  skip it (the model is told not to retry), or skip and type what to do instead (the model reads
  it as your direction). `↑↓` or the displayed option numbers choose, `Enter` confirms, `Esc` skips. Nothing is chosen
  when the question appears, so an `Enter` meant for something else never runs a command; and as
  soon as you type into the editor, every key is the editor's and the question waits. Several
  questions wait in order, `+N more waiting` says how many. A line that does not fit the screen
  wraps with a hanging indent: a choice's label under its own start (after the number), and its
  hint, when it does not fit beside the label, on a dim row of its own under the label; a wrapped
  reason sits two columns further in than where it starts. With a plain line chat there is no one
  to ask, so such a command is refused and the model told why.
- **Always allow shows the command being approved.** Its hint lists base-command grants, such
  as `touch *`, `git diff *`, `npm run test *` or `npx eslint *`, including every entry for a chain.
  All options, paths and other arguments of that command are allowed. If a backend omits the
  entries, the choice keeps its generic hint. See the
  [entry rules](../../../extensions/coding/docs/run-command.md#who-decides).
- **Command-prefix grants can last for this session or this workspace.** When offered, the
  session choice shows the same proposed prefixes as Always allow but explicitly says they are
  not saved. npm scripts keep `npm run <script> *`; npx keeps `npx <command> *`, without pinning
  package versions or distinguishing check/fix modes. `find *`, `sed *` and `node *` include
  editing and execution options. No separate path, secret-file or package-verification approval
  follows a command grant. Built-in approvals have the same behavior; `always_ask` always asks.
- **Grants are command-only.** The UI shows the base-command scope a grant gives. Different
  programs, Git/GitHub CLI subcommands and npm scripts still need their own approval.
- **You can type while it works; messages wait their turn in the backend's queue.** A message is
  sent at once, and the backend decides: it starts it, or, while a run goes (a prompt, or a run
  it started itself to deliver finished background work), keeps it in the conversation's
  first-in, first-out queue, outside the history and summaries. The chat keeps no queue of its
  own: it shows the backend's, from the transcript feed (the queue's changes, a line that started
  or was refused), as a `⏳ N queued` row and one row under it for each of the first three
  messages (`  "also update the README"`, one line each, a line break becoming a space, cut with `…`
  at the width of the screen), then `  … N more` for the rest. The rows share the footer with the
  approval and the editor, which win: when little room is left the queue keeps its count row, and
  ends with `…` when a message row was left out. The backend starts
  a queued line itself once the model has finished its turn, without waiting for background tasks
  or sub-agents (those keep running and their results are kept for the next prompt). While the
  agent waits on `await_tasks`, the line stays queued while the grouped tasks run (the status line
  says "follow-ups are queued" when a line waits), then runs once the model has finished. A line
  is shown as sent (`›`) when the backend starts it. One the backend refuses (a queue that is
  full, a line too long to queue, or a queued line that cannot start, such as an unknown skill) is
  printed as `✗` with why, and the chat goes on. Chat commands (`/model`, `/changes`, `/exit`,
  etc.) run at once, even while a run goes. The editor takes several lines (`Shift+Enter`), keeps
  your history (`↑` at the top), completes `/` commands and skills with `Tab`, and folds a large
  paste into one marker. Steering a running agent is not supported.
- Finite background commands and sub-agents keep the prompt active until their results arrive.
  Persistent services can outlive it; their completions are reported at the next prompt.
- A message has no turn limit: the model keeps working until it is done, so Ctrl+C is how you stop
  one that goes on (`MAX_TURNS` in the backend's environment sets a cap if you want one).
- Ctrl+C stops the running message (and skips a question it waits on); history stays valid, and the
  next message continues from it. `/stop` does the same from the prompt, keeping the conversation.
  With nothing running, Ctrl+C asks to be pressed again to leave, so one stray press never leaves
  the chat. Pressed again while the message is still stopping, it leaves the chat at once, as
  [leaving](#leaving-the-chat) does (the screen chat), or, in the plain line chat, leaves and
  exits 130. At the line chat's input line it leaves. Ctrl+C during startup stops the backend that
  is starting. Lines waiting are still sent after a stopped message, and stay when you leave.
- `/model` lists the models of your profile, with their ids, and `/model <id or name>` switches to
  one, from the next model call on, keeping the history
  ([models and keys](../../backend/docs/harness.md#models-and-keys)). The switch is made by
  id; a name only finds the model, and one that two models share is refused.
- `/attach <path> [more paths]` stages files for your next message (a path is relative to the
  directory you started the chat in, or absolute; a leading `~` or `~/` is your home folder
  (`~user` is not expanded); a path with spaces goes in quotes).
  `/attachments` lists what is staged, with name, type and size, and `/detach [name]` takes one
  file off, or every one. The staged files are sent with the next message you send, including one
  the backend queues behind a run; once it is sent, exactly those files are cleared, and a file
  you stage while the send is still in flight stays staged for the next message. A message the
  backend refuses keeps them all. A file must be a regular file of 1 byte up to 32 MiB (a link to
  one is followed), and a message takes at most 20 files. A file up to 2 MB travels inside the
  message, and all of those together may hold 3 MB; a larger file is **uploaded** to the
  conversation when it is staged and the message names it by reference, so size is no reason to
  refuse it until it passes what the backend accepts. The backend checks an uploaded file as it
  does any attachment, and one it refuses (not what its type says, over its quota) is printed with
  its reason against the path you typed, and nothing is staged. An uploaded file that is then
  detached stays with the conversation until it is deleted. The limits hold across `/attach`
  commands, even ones that overlap (the ones that fit are staged, the rest refused). The file is
  read from one open handle: it is checked and read there, and never more than the limit and one
  byte are read, so a file that grows while being read, or a special file (a pipe, a device) that
  claims a small size, is refused, not read whole. Its type comes from its extension (the same
  table the workbook uses: images, PDF, text, CSV, JSON, `.xlsx`); an unknown extension, a missing
  file, a directory or one too large is refused with why, and nothing is staged. Names and paths
  are printed with control characters (escapes, bidi overrides, newlines) shown as `\u…` escapes.
  A model whose limit on an image's size is lower is not a reason to refuse it either: the
  backend fits an image to the model in use (scaling it, or cutting a very tall one into tiles).
- `/paste` stages what is on your clipboard, however large: files you copied (in a file manager)
  as `/attach` stages them, else the image (a screenshot), which is uploaded under a name made from
  the time (`clipboard-20260312-153045-123.png`; PNG, JPEG, GIF and WebP are taken, by what the
  bytes are, not by what the clipboard says). It prints what was staged, with the same warning
  `/attach` gives for a model that cannot see images, and, when it stages nothing, why in one
  line: an empty clipboard, an image in a format that is not sent, a clipboard that cannot be read
  here, each ending with `/attach <path>`, which works everywhere. An image over what the backend
  accepts (32 MiB) is refused by its size before any of it is sent. Files named by the clipboard
  are taken only by absolute path (another application named them, so a relative path or a `~` is
  refused, not read from the chat's folder or home). **Ctrl+C or `/stop` cancels an upload still
  going** (it is said, and nothing is staged), as it stops a run.

  A terminal can only paste text, so a paste (`Ctrl+Shift+V`) of an image does nothing by itself;
  `/paste` reads the clipboard itself, through the terminal library's native helper: macOS,
  Windows, and Linux under X11, where it needs the `DISPLAY` of the terminal window. A chat run
  inside tmux often has no `DISPLAY`, or a stale one: the chat says so when it finds none, and
  `tmux set-environment DISPLAY "$DISPLAY"`, run from a shell in the terminal window, gives it
  back. **`Ctrl+V` does the same as `/paste`**, whatever is typed in the editor (which it leaves
  as it is) and even while an approval waits, and so does a paste of no text, which a terminal may
  send for an image-only clipboard and the editor would drop without a word. Where `Ctrl+V` is
  the terminal's own paste, use `/paste`.
  **A model that cannot see images is told, never blocked.** The chat reads which media types the
  model in use takes (`model.native` of the conversation's details) and, when you stage an image
  it cannot see, prints one line, such as `⚠ DeepSeek V4 Flash can't see images: shot.png will
reach it as a placeholder. /model to switch.` The file is still staged and sent: the model reads a
  named placeholder instead of the picture. The same line appears when `/model` switches to such
  a model while images are staged, and, from the backend, when a message that carried an image
  starts on a model that cannot see it (`attachmentNotices` of `prompt_started`), as a notice, not
  an error. The backend's notice leaves out the files you were already warned about for that
  message (so nothing is said twice) and is always printed for any other file, such as one another
  client sent. A notice in a replayed history (resuming or attaching to a conversation) is not
  printed again: it was told when the prompt ran. A server that does not say what its model sees is not warned about. Files the model
  reads as text (PDF, spreadsheets, text) are never named. The staged files are not in the status line.

- `/<skill>` anywhere in a message runs that [skill](../../../extensions/coding/docs/skills.md)
  with the message, at the start (`/git submit`), in the middle or at the end
  (`review this, then /git`), including `disable-model-invocation` skills. A message that starts
  with a `/name` no skill has is reported as an unknown command and not sent. Skills that didn't
  load are listed, with why, when the chat starts. Tab after a `/` completes skill names (and,
  at the start of the line, the chat's commands); press it twice to list them.
- `/exit`, `/quit` and Ctrl+D (on an empty line) leave the chat and keep the conversation going;
  `/stop` stops the running message and `/close` ends the conversation
  ([leaving](#leaving-the-chat)). `/help` lists them.
- Plain and piped input keeps reading lines while a prompt runs, sending them in order like the
  interactive editor. End of input waits until every line the backend accepted has run, then
  closes the conversation.
- Closing the terminal window or `kill` (SIGHUP, SIGTERM) leaves the chat the way `/exit` does, and
  the process exits 129 or 143. A `kill -9` can't be caught: the chat's subscriptions end with its
  connection and the conversation goes on, but a backend this terminal started stops, as its
  stdin, a pipe from the chat, closes.

### Leaving the chat

Leaving **detaches**: the conversation, its tasks and processes, the run in progress and the lines
waiting in its queue go on running on the backend, and only the terminal's own part ends (its
subscriptions to the conversation, its approvals and its usage). A question waiting for an answer
keeps waiting. The terminal prints one line with how to come back:

```
→ detached from conversation <id> (resume with --resume <id>, end it with /close)
```

When a run is still going, or lines are still queued, nobody is attached to watch them, so the
line says so (still one line, naming only what applies):

```
→ detached from conversation <id>; a run is still going and 2 lines are queued. /stop stops it, /close ends the conversation, resume with --resume <id>
→ detached from conversation <id>; 1 line is queued. /close ends the conversation, resume with --resume <id>
```

The run and the lines are read when leaving starts. `/stop` is only mentioned when a run goes.
Failing to write the line (a hung-up terminal) never stops the leave: the conversation is still
closed or left, and the process exits as it would.

| You do                                                     | The conversation                                   |
| ---------------------------------------------------------- | -------------------------------------------------- |
| `/exit`, `/quit`, Ctrl+D on an empty line                  | detaches: it goes on                               |
| Ctrl+C at an idle prompt, twice; Ctrl+C while stopping     | detaches                                           |
| SIGHUP (closing the window), SIGTERM (`kill`)              | detaches, then the process exits 129 or 143        |
| `/stop`, or Ctrl+C while a run goes                        | the run stops; the conversation and its queue stay |
| `/close`                                                   | ends: it closes, its queued lines are dropped      |
| the plain line chat: `/exit`, Ctrl+D with stdin a terminal | detaches, without waiting for the run              |
| the plain line chat: input that simply ends, stdin piped   | closes, after every line sent has run              |
| a failed chat                                              | closes                                             |

Whether input that ends was typed is decided by **stdin**, not stdout: a piped `sheavly chat` and
`sheavly chat 'do X' < /dev/null` end on a closed pipe, so they wait for the run and close even
with stdout on a terminal; only an end of input at a stdin that is a terminal (Ctrl+D)
detaches. A SIGHUP or SIGTERM keeps its handler until the last leave has finished: one that
arrives during it waits for that same leave and then exits 129 or 143, and a second is ignored.

`--setup` (the wizard alone opens no conversation), the [demo](demo.md) and the
[workbook](workbook.md) are one-shot: each closes the conversation it opened.

A terminal that **started its own backend** (`npm run dev:terminal` with no `BACKEND_URL`, no
server given) cannot detach: that backend is a child that stops with the terminal, and a
conversation cannot outlive its backend. Leaving it, whichever way, closes the conversation, stops
the backend and prints `→ conversation ended`. A terminal that connected to a running backend (the
`BACKEND_URL` or the server `sheavly chat` found) never stops it.

The settings are the demo's ([the demo](demo.md#settings)). Conversations are kept by the backend
across restarts. `npm run dev:terminal -- --resume <conversation-id>` resumes one under its own id,
with its history, workspace and model selection ([how it attaches](#resuming-a-conversation)).
`sheavly conversations list` shows the ids, and which conversations are still running. An
optional message after the id is sent as the next prompt. A failed prompt keeps completed tool
work and the user's message.

### Resuming a conversation

`--resume <id>` asks the server for the conversation (`GET /conversations/{id}`):

- **Live** (it is running on the server: one a client created and nobody has talked in yet, one
  another front end is attached to or following, or one this machine left running): the chat
  **attaches** to it as it is. Nothing is reopened, started or taken over, and the chat runs on
  what the server says of it (its folder, model and permission mode), not on a new start.
- **Not live** (the server answers `not_found`): the chat **reopens** it from its saved history,
  as a stored conversation always was.
- A conversation that closes between the question and the attach is reopened once and read again;
  an id no conversation has fails the chat in one line.

Either way the screen then draws what the conversation holds, so it does not start blank: it
reads the conversation's tree and its main agent's channels from the start
(`attachChannels` in `@sheavly/client`), merges them in the order things happened and draws every
entry through the chat's own drawing (the same items, rows and placement of a sub-agent's card
under the call that started it as when the chat is there), then follows what comes next from the
same connection, so nothing is drawn twice and nothing is missing between the two. What it
shows, in that order: the messages sent (`›`, once each, from the run that answered them), the
replies, steps and results, finished tasks and sub-agent reports, refused lines (`✗ <line>:
<why>`), notices of the conversation, and, when the server restarted since, one line saying what
did not survive: `server restarted: 2 nodes lost, 1 approval given up` (each part only when it is
not none, singular for one; a restart that lost nothing draws no line). A turn the server's
restart cut off ends where its channel was closed, marked as failed for the terminal's shell
integration, and the chat is ready for the next line; it has no row of its own, the restart line
tells what happened. A turn still going stays going. The feed after the replay stops (`✗ lost
the live feed`) only when the tree's channel or the newest main agent's channel ends; the end of
an earlier main agent's channel, which a reopen closed, is expected and ignored.

What the replay does not do and does not show:

- **It makes no sound and refreshes nothing for the past.** The terminal bell stays silent for
  everything in the replay (a reply that completed, a tool that ran long) and rings as usual for
  what happens after it, and the status line's model and branch are read once when the replay is
  drawn, not at each run's end.
- **Approvals come from the approval stream, not from the replay.** The replay draws nothing for
  a request or its answer. A request still waiting is asked as it is live (with the bell), below
  the history it concerns, and can be answered; one answered while the chat was away is not asked again and is not shown. A
  request waiting never times out.
- **The queue and the status line are read as they stand**: the waiting lines come from the
  server after the replay, and the usage and background counts as in every chat.
- **What only this screen said is not replayed**: the startup banner and profile lines, the
  output of `/` commands, notices of the screen (a permission mode, a lost connection) and
  background commands' output. A sent message is drawn from the text the server kept, which a
  line over the queue's length limit (`MAX_QUEUED_LINE_CHARS`) has cut.
- **A long history is cut**: when the server's history is more than one request reads, the chat
  draws the last part and says `N earlier items not shown` first, then that `/earlier` loads the
  rest; a conversation reopened more often than one request names says `N earlier sessions not
shown`. A tail too large for one request is read again with a quarter as many entries, down to
  one per channel, so a resume does not fail for the size of a history.
- **`/earlier` loads what the cut left out**, a page at a time (`EarlierHistory`, which reads
  `QUERY /conversations/{id}/history` through `loadEarlier`, 200 entries of each channel, fewer
  when the server says that is still too much to read at once). The page is drawn as the replay
  was, oldest first, and a line under it says how many entries are still before it (`/earlier`
  again loads more) or that it is the start. It draws into the transcript, so it is refused while
  a run goes (a streamed reply would be cut by it), and a page that fails says why and is asked
  again by the next `/earlier`. The pages come after what the chat shows, not above it: the
  terminal owns its scrollback.
- **The plain line chat** draws the replay too, as text, with no echo of the user's lines (it
  never has one).

`--resume` with no id picks the conversation itself: the most recently active one whose workspace
is the current folder, on the current profile.

- **The folder** is the chat's folder (`WORKSPACE_ROOT`, else the current one) as a real path
  (symlinks resolved), the form a conversation's workspace is stored in. A conversation of a parent
  or of a sub folder is not it, and a symlinked folder finds the conversation of its real path.
- **The profile** is `--profile` when given, else the one the folder runs on (its binding, else
  the default). A conversation of another profile is never picked; with no profile set up there is
  nothing to resume: it prints the one line below and does not start the setup wizard.
- **Most recently active** is the stored `updatedAt`; two with the same one are told apart by id.
  `QUERY /stored-conversations` lists live conversations as well as closed ones, and a live
  conversation's `updatedAt` follows its entries and changes to its title, model and status, so one
  that was left running (detached) counts like any other, and renaming or closing an old
  conversation makes it the latest. It is asked with the `workspace` and `profile` filters, so the answer holds only
  the folder's conversations; the server does not page it.
- **It says which one it picked**, before it attaches: `→ resuming <title> (<id>)`, the title as
  one plain line cut at 80 characters (a title comes from a prompt, so line breaks and escape
  sequences are escaped), or `→ resuming conversation <id>` for a conversation with no title.
  Then it goes on as `--resume <id>` does: a live conversation is attached to, a stored one is
  reopened.
- **With none** it prints `no conversation to resume in <real path>` on one line, exits with 1 and
  starts, reopens and attaches to nothing.

A bare `--resume` is `--resume` at the end of the arguments or followed by another flag (an argument
that starts with `-`, which stays an argument). A word after it that is not a conversation id fails
the chat with `--resume requires a conversation id, or no value to resume the latest conversation
of this folder`, so a mistyped id never resumes another conversation; the first message of a bare
`--resume` therefore cannot follow it directly. `--resume=<id>` is read as `--resume <id>`: a whole
argument that starts with `--resume=`, whose value must be an id, so `--resume=` and
`--resume=<not an id>` fail with the same error. A word that merely contains `--resume=` is part of
the prompt.

Leaving a resumed conversation detaches from it like any other ([leaving](#leaving-the-chat)); the
chat's start line says `→ conversation <id> (resume with --resume)`.

A conversation resumed with `--resume` runs on the profile it started on. A `--profile` given
with it that names another profile is ignored, and the terminal says so before it reopens
anything: `→ conversation <id> runs on its own profile Home (<id>); --profile <id> ignored`.

### A chat on a chosen profile

`npm run dev:terminal -- --profile <profile-id>` starts the chat on that profile (the demo takes
the same flag). The id is the profile's lowercase UUID, as in `~/.sheavly/profiles/<id>/`; it is
removed from the prompt words. An explicit profile beats the workspace binding, which beats the
default profile.

It is for this run only: nothing is bound, no default changes and neither `config.json` nor
`profile.json` is written, so chats on different profiles can start at the same moment. Setup is
not consulted for it (`queryWorkspaceProfile` and the readiness check of the workspace are
skipped); the named profile is checked instead, before a conversation opens:

- a malformed id fails like a malformed `--resume` id, and a missing value is the same error;
- an unknown id is `There is no profile <id>`, never a fall-back to another profile;
- a profile that exists but has no usable model or key is reported by name as not ready;
- `--setup` with `--profile` is refused: setup binds a profile and sets the default.

The startup banner says which profile the chat runs on, next to the conversation line:
`→ profile Work (<id>)`. `/model` and `/effort` still remember their choice on that profile.

### A chat on a conversation another program created

A launcher that must know which conversation a chat is (the tmux client, one chat per pane)
creates the conversation itself: it calls `POST /conversations` through the API (`@sheavly/client`),
with the folder the pane works in as `workspace`, and starts the chat with `--resume <id>`. It
holds the id before the chat exists, so two chats started at once in one folder cannot be mixed
up, and it needs neither the home folder nor the chat's output (the banner line
`→ conversation <id>` is for people, and a launcher should not depend on it). This is the
supported way for another program to learn a chat's conversation id.

`--resume` on a conversation that is already live attaches to it as it is, even when the launcher
or another front end is attached to it too: nothing is reopened, started or taken over, and the
chat draws what the conversation holds first ([resuming](#resuming-a-conversation)). It starts no
second one. An id no conversation has fails the chat in one line and starts none. Things a
launcher must know:

- **The chat's end does not end the conversation.** Leaving a chat detaches
  ([leaving](#leaving-the-chat)): the conversation stays live, with its run, its tasks and its
  queued lines, and the launcher's own calls on it keep working. A launcher that wants a pane's
  conversation to end with the pane closes it itself: it calls `DELETE /conversations/{id}` through
  the API, or the user types `/close` in the chat. A closed conversation leaves the live ones and
  is kept as closed, so later calls on it get `not_found` until it reopens it
  (`POST /stored-conversations/{id}/reopen`). Reopening builds it again, so its project trust is
  judged again against the trust store and the folder's `.sheavly/` as they are then; its folder
  and profile stay as created. The chat closes the conversation only for `/close`, for piped
  input that simply ends (a chat with no terminal and no `/exit`) and when it fails after it
  joined. Several chats can join one id, and one leaving or closing ends only its own part,
  except `/close`, which ends the conversation under the others.
- **Folder and profile are fixed when the conversation is created.** `--profile` given with
  `--resume` is ignored, and the notice that says so is printed only for a conversation the store
  lists (live or closed) that runs on a different profile. Setup still runs for the chat's own
  folder before it joins, so a chat without a terminal in a folder with no ready profile fails
  even when the conversation's profile is ready (with a terminal it opens the setup wizard).
- **Trust comes first, and is a person's decision.** Trusting a folder makes the code in its
  `.sheavly/` hooks run, so a launcher calls the API's trust route only after the user chose to
  trust that folder, never as routine for every pane (the route is refused when the backend
  listens beyond this machine). A conversation loads its hooks when it is created, and trusting
  afterwards changes nothing for it: trust the folder, then create the conversation, then read
  `projectTrust` from `GET /conversations/{id}` and start the chat only when it is `trusted` or
  `no_hooks` (`changed` means the folder's `.sheavly/` changed since it was trusted, and no hooks
  run).
- **Do not pass `--trust` with `--resume`.** It trusts the folder the chat runs in
  (`WORKSPACE_ROOT`, else the current folder), not the conversation's, and does so before the id
  is looked up, so a chat that then fails still leaves that folder trusted. It does not make the
  joined conversation load hooks, and the banner's hint to rerun with `--trust` does not help a
  conversation that is already live. Without `--trust` nothing is sent, and a folder already
  trusted stays trusted.

`resume-live.processes.test.ts` (`apps/sheavly/src/chat/__tests__/`) runs the real command on a
real server for attaching, the replay of what a live conversation already holds (in the plain
line chat), two chats at once (each ends by its input ending, which closes), a missing id and the
trust cases above, and checks that trust after creation changes nothing for a live conversation.
`detach-live.processes.test.ts` runs `/exit` and `/close` on a conversation with a run going and a
line queued: after `/exit` it is live, its run goes on and its queue is intact, and `--resume`
finds it again; after `/close` it is gone from the live ones. Neither covers the `--profile`
notice, setup failing before the join, a refused `--trust`, a killed chat, or two chats on one id.

## Setup

### Model effort

`/effort` shows the current reasoning effort. `/effort low`, `/effort medium`, `/effort high` and
`/effort extreme` change it, with the selection shown in the status line. The profile remembers
the effort for this model, separately from every other model. `/model` switches restore the
selected model's latest remembered effort, or medium when it has none. Existing conversations
and sub-agents retain their own selections; new conversations use the profile's latest pair.
Efforts take effect at the next model call, not midway through a response.

On a workspace without a ready profile, the interactive chat opens setup before creating a
conversation. You can also open it explicitly with `sheavly setup`, which runs it on the running
server and ends without a chat, or with `npm run dev:terminal -- --setup`, including when a
profile already works.

1. Choose an existing profile or create one, such as Personal or Work.
2. Choose an existing model or add one. For a new model, choose a provider from the backend's
   installed adapters. The form asks the context size ("300k" or "1M"), then only for required
   fields, using provider defaults for optional ones. It derives a display name from the model/deployment; use Edit model settings
   to rename it or change advanced values. Claude's output limit defaults to the model's documented 128000 for recognized IDs. Reasoning
   effort defaults to medium until you select an effort.
3. Enter the settings and API key. The key is masked, including paste, and sent only to the
   write-only credential route. Existing keys are never loaded into an input or shown again.
   For Azure Claude models requiring adaptive thinking, choose **adaptive** under Thinking mode
   and leave Thinking budget empty. Max tokens is the output limit per reply, not the context
   window; leave it empty for the model's default, and set one only to lower it. A low value
   can cut off adaptive thinking before any text or tool call.
4. Choose **Save and finish**, or **Test connection** to make a small provider API call.
   A failed check lets you replace the key or edit the model settings in the same screen.

The chosen profile is bound to this workspace; an existing default for other workspaces is kept.
The first profile also becomes the default. The selected model is used for the new conversation.
Reopen `--setup` to add more profiles or models, edit model settings, or replace a key. All writes
go through the [setup API](../../backend/docs/api.md#setting-the-backend-up), including when the
terminal connects to an existing backend.

Esc or Ctrl+C cancels setup and stops a backend this terminal started. Settings already saved
remain available to finish next time. An unconfigured chat with piped input exits with a short
instruction to run interactive setup first; it never consumes the piped text as a key. A ready
workspace goes directly to chat, with no setup questions.
