# The demo

One prompt, a real model, every tool, printed as it happens: `npm run demo -- "your prompt"`. It calls the real API and costs money (a fraction of a cent for a short prompt). Its prompt waits
for the background tasks it started before it ends (Ctrl+C stops waiting).

With no prompt supplied, it asks "Read package.json and tell me the project name." The fallback
is authored in `src/demo/demo.prompt.ts`; the CLI passes supplied prompt text through unchanged.

## Settings

What a run includes and how it's set up are [the backend's settings](../../backend/docs/serve.md#settings),
passed in the environment to the backend the demo starts: `WORKSPACE_ROOT`, `SHOW_MODEL_CALLS`,
`SHEAVLY_HOME` and `SHEAVLY_TRUST_FILE`. The models and keys it runs on
are in your profile (`~/.sheavly`), not here: see
[models and keys](../../backend/docs/harness.md#models-and-keys). The
`--trust` flag trusts the workspace's `.sheavly/` hooks: `npm run demo -- --trust "your prompt"`.
`--profile <profile-id>` runs it on that profile, for this run only, as in
[the chat](chat.md#a-chat-on-a-chosen-profile). The demo has no settings of its own.

## How it prints

The demo reads the conversation as the chat does, through its channels: the tree's and the main
agent's, drawn through the same item path (`Renderer.item`), so a run prints what a chat would show
of it. It sends the prompt with the prompts route and reads the end of the run from the main
agent's channel (its `done`, or a `run_failed` before it, which the demo reports and exits 1 for).
A channel that can no longer be followed is said, and the demo stops waiting for the run's end. To
keep what a run did, use the [workbook](workbook.md), which saves every entry of every channel.

## The backend

The chat, the demo and the workbook each start a backend of their own (`npm run serve` of
`@sheavly/backend`, on a free port with a token made for it) and stop it on the way out, even
when killed: its stdin is a pipe from the terminal, and it stops when that closes. Its output
(skills that didn't load, model calls with `SHOW_MODEL_CALLS`) shows in the terminal.

To use a backend that's already running instead (another UI's, or one on another machine), set
`BACKEND_URL` and `BACKEND_TOKEN`: the terminal then starts nothing and leaves it running, and that
backend's own settings decide the run. `--trust` is the one flag it still acts on: it asks that
backend to trust the terminal's own folder (`WORKSPACE_ROOT`, else the current one) before the
conversation starts, as a backend it had started itself would have, and the conversation runs in
that same folder, so what is trusted is what runs (for new conversations: with `--resume` the
folder is trusted but the conversation runs in its saved folder). A refusal is reported with the
folder named, as one line of at most 200 characters, hidden entirely when it echoes any 8
characters of the token, and the token is never printed; a backend that does not answer
in 10 s fails the start. If the backend refuses the demo's folder as a workspace (the home folder,
say), the demo says so and runs in the backend's own folder, untrusted. The terminal never reads the discovery file, so it
does not find a running server by itself: with neither variable set it starts its own.
