# Hooks

The `Hook` contract (`@sheavly/core/hook/`): what a hook can do and when. How the loop runs them is in [@sheavly/loop's run.md](../../loop/docs/run.md#hook-order); the built-in AGENTS.md hook and `.sheavly/` project hooks are in [@sheavly/workspace](../../workspace/docs/).

## Hook points

| Handler           | When                                                    | Can                                                                     |
| ----------------- | ------------------------------------------------------- | ----------------------------------------------------------------------- |
| `sessionStart`    | Once per run, before the first turn                     | Add opening context                                                     |
| `beforeTurn`      | Before each model call                                  | Add context, add system instructions                                    |
| `beforeModelCall` | After `beforeTurn`, just before the model is called     | Replace the messages sent to this one call                              |
| `beforeSummary`   | Before a summary is written                             | Choose how much stays word for word, supply a section                   |
| `afterSummary`    | After the checkpoint is in history                      | Add context back                                                        |
| `aroundToolCall`  | Around each tool call                                   | Block it, change its input or result (including its `artifacts`)        |
| `afterTurn`       | After each turn, with its reply and tool results        | Observe, record                                                         |
| `taskCompleted`   | When finished work is delivered to the model            | Add context                                                             |
| `notice`          | For each persistent harness notice that reaches history | Add context                                                             |
| `approval`        | When a tool waits for approval, before any UI hears it  | Stop it (skip, or skip with a message); never approve; a throw skips it |
| `sessionEnd`      | Once, when the run's outcome is known, before `done`    | Clean up, record                                                        |
| `onError`         | When the run fails, before the error reaches the caller | Log, report                                                             |

Order: hooks run in the order given. A hook can also say `after: ['other']` to run after the hooks
it names, whatever order they were given in; project hooks may export `after` too. The loop checks
it when the run starts: a duplicate name, an unknown name or a cycle fails the run before its first
model call.

`aroundToolCall` sees the result's `attachments` with inline bytes (the tool's own output, before
the loop stores them); every other handler sees messages that hold references only. The loop
stores what the hook returns after it, taking only inline files, never a reference.

A handler that throws never fails the run: it is reported as a `hook_failed` event and a
`hook-failed` notice the model sees, and the run goes on without that contribution. The exceptions
fail closed: `aroundToolCall` and `approval` block the call.

Two ways to tell the model something:

- **`addContext`** (`sessionStart`, `beforeTurn`) adds a user message kept in history, emitted as a
  `context_added` event naming the hook. Use it for things that happened ("tests failed").
- **`addInstructions`** (`beforeTurn`) adds system instructions for this turn's model call only.
  They go on `ProviderRequest.instructions` after the run's own `instructions` option, in hook
  order, and are never stored in history. Call it every turn they should apply. Use it for
  standing rules, like AGENTS.md.
  - Keep the text the same from turn to turn. Instructions come first in the prompt, so a change
    invalidates the provider's cached prefix (tools and every message after it) for that call.
    Anything that changes per turn (a clock, a counter, the current file list) goes in
    `addContext`, or in a `beforeModelCall` edit that is deterministic.

## Context state

`beforeTurn` also receives `context`: `window`, the model's context window in tokens, and `used`,
the tokens the context held as of the last model call (its input plus its output). They are the
numbers the loop tells the agent, so a hook (one that hides old output, or a summary) decides from
the same ones. Either is left out when unknown: `used` before the first call, and `window` for a
provider that doesn't report one. `beforeModelCall` gets the same `context`.

## Changing what the model sees

`beforeModelCall` receives `{ turn, messages, context, signal }` and returns the messages to send
instead, for that one call. Return `messages` to change nothing. Use it to hide old tool output,
drop stale file reads or redact; none of it touches stored history, which the turn keeps
appending to, so replay and a UI's own view of the conversation are unchanged.

- Hooks run in the order given, after `beforeTurn`, and each gets a deep copy of the previous
  hook's result. Editing a message in place, or the array, changes nothing stored.
- Every result is parsed as a list of messages and checked (`assertValidHistory` in
  `@sheavly/loop`): it is not empty, each tool call is paired with its result (no call id twice,
  no result without its call), and the latest user message is still the last user message, word
  for word. A result that breaks this fails the run with an `InvalidHistoryError` naming the hook,
  before the model is called. A hook that returns its input unchanged is never blamed.
- A hook can drop or edit older messages, and it can add messages. A hook whose result changed
  the messages is reported with a `model_input_changed` event
  (`{ hook, turn, added, removed, edited }`, counts only), so a UI or log can show that something
  changed what the model saw. Messages have no ids, so they are matched by what they are: a tool
  result by its call id, an assistant message with calls by its call ids, any other message by
  its text. A rewritten tool result is therefore `edited`, while a reworded user message counts
  as one removed plus one added. Reordering is not reported. The event detects; it doesn't
  prevent: the hook is trusted code, like a project hook behind workspace trust. Use
  `addContext` (`context_added`, kept in history) for what should be recorded, and this for
  what only this call should see.
- If the run is aborted while a hook runs, the run ends `interrupted`, as with any abort.
- Make edits deterministic. A provider reuses the prompt prefix that is byte-identical to the
  previous call (prompt caching), so a hook that trims differently every turn misses the cache
  every turn. Change an old message once, the same way every time, or not at all: hide what is
  older than a fixed point and move that point in steps, not by one message per turn.
- The model's reasoning for a message you keep is sent as it was; whether a provider still accepts
  a signed reasoning block after the messages before it changed is that provider's rule (see
  [providers](providers.md)).

## Around a summary

When the loop is given a `summary` option ([summaries](../../loop/docs/run.md#summaries)), two
hook points surround each checkpoint. Neither runs without that option.

- **`beforeSummary`** receives `{ reason, messages, context, signal }`: why (`threshold`, `manual`
  or `overflow`), a deep copy of what the model sees now, and the window and last usage. It may
  return `{ keepTokens?, sections? }`, or nothing to change nothing.
  - `keepTokens` replaces the policy's tail for this summary: a larger one summarizes less. The
    cut still never splits a tool call from its result; when nothing older than the new tail can
    be summarized, the policy's cut is used. With several hooks, the last one to return it wins.
  - `sections` are added to what the summarizer wrote; one with an id already there replaces it
    (a later hook's replaces an earlier one's). Use it for what only the project knows, such as
    rules that must survive every summary.
  - The result is parsed (unknown keys, a non-positive `keepTokens` and duplicate section ids are
    refused), and the merged checkpoint goes through the same checks as the summarizer's own
    (smaller than what it replaces, valid history). A bad result, or a throw, is a
    `summary_failed` event naming the hook; the run goes on with the unchanged view.
  - A `keepTokens` so large that the checkpoint is not smaller than what it replaces fails the
    same way, and a failed threshold summary counts toward `maxFailures`. A `keepTokens` with
    nothing older to summarize falls back to the policy's cut without an event.
  - A hook that ignores its `signal` does not hold the run: the loop stops waiting for it when the
    run aborts, as it does for the summarizer.
- **`afterSummary`** receives `{ reason, checkpoint, messages, signal, addContext }`, after the
  checkpoint is appended and `summary_done` is emitted. `addContext` adds a user message after the
  checkpoint, kept in history and emitted as `context_added`, so use it to bring back what the
  summary dropped, such as instruction files. It throws like `afterTurn`: the run fails.
  - `checkpoint` and `messages` are copies, so editing them changes nothing stored.
  - A hook that ignores its `signal` does not hold the run: the loop stops waiting for it when the
    run aborts, asks no later hook, and ignores an `addContext` that arrives after the abort.
  - What it adds is not size-checked: the checkpoint's own size rules ran before it, so keep what
    you add small, or the next summary has to shrink it again.
  - The checkpoint's text comes from tool output and model replies, which can carry text written
    to steer a model. `addContext` adds a user message, so never copy the checkpoint's text into
    it; add what the hook itself knows, such as the instruction files.

## Adding a hook point

1. Add its name to `HANDLER_NAMES` in `hook.constants.ts` and its signature and context type to
   `HookHandlers` in `hook.types.ts` (the typecheck fails if a name has no signature).
   `Hook`, `handlerNames` and the project-hook schema derive from that list.
2. Add a runner in `packages/loop/src/hooks/` and call it from the loop.
3. Name the runner in `RUNNERS` in `packages/loop/src/hooks/__tests__/handler-coverage.test.ts`:
   the typecheck fails until you do, and the test fails if it does not exist.
4. Test it in `packages/loop/src/hooks/__tests__/` and in the loop (`stream-agent/__tests__/`).

Every handler is given the model's view of the history (the newest checkpoint as text, then the
messages it kept), never the stored `summary` entries; see
[summaries](../../loop/docs/run.md#summaries).

Not built: a user-level `~/.sheavly/`.
