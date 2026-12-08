# The provider contract

What a model backend implements (`@sheavly/core/provider/`). The built-in backends and how to add one are in [@sheavly/providers](../../providers/docs/backends.md).

## The request

A provider (`packages/core/src/provider/`) is one method, `stream(request)`, returning
`StreamEvent`s. Every model call gets a fresh `ProviderRequest`:

| Field          | What it is                                                                                                                                                 |
| -------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `instructions` | System instructions for this call, or none: the run's `instructions` option, then what `beforeTurn` hooks added (e.g. AGENTS.md), joined with blank lines  |
| `messages`     | The conversation history (a copy) as `ProviderMessage`s: user, assistant and tool messages, their attachments already resolved for this provider           |
| `notices`      | An optional ordered array of typed `HarnessNotice` values: transient harness data sent after history, never part of it                                     |
| `temperature`  | An optional sampling hint for repeatable work (a summary). An adapter sends it only where its API accepts it with the call's other settings, else omits it |
| `cacheKey`     | An optional opaque session identifier an adapter maps to its backend's cache routing key, or ignores when it has none                                      |
| `tools`        | The tool definitions (name, description, JSON schema)                                                                                                      |
| `signal`       | Aborts the call                                                                                                                                            |

`instructions` are rebuilt each turn and never stored in `messages`, so they can change between
turns (an edited AGENTS.md) without touching history. The Responses client sends them as the
API's `instructions` field.

## Connection reports

A provider that cannot reach its backend says so on the stream with `model_connection`
(`ModelConnection`, `@sheavly/protocol/connection/connection.types`) and goes on waiting or
retrying instead of failing the call: `offline` (this machine has no connection), `provider_unreachable`
(the connection works and the provider does not answer; a retry count is attached) and `restored`
once the call got through. They come before any text of the reply, repeat nothing already said, and are never
kept in history. A provider that never waits sends none. How the built-in backends decide is in
[@sheavly/providers](../../providers/docs/backends.md).

## Harness notices

`HarnessNotice` (`@sheavly/protocol/notice/notice.types`) separates transient harness data from user
input and standing instructions. Its first kind, `context-usage`, carries validated context
counts with at least one of `window` or `used` known. Unknown counts are omitted, not zero.

`output-continuation` carries the recovery `attempt` and an optional explicitly configured
`maxAttempts`. Its formatter asks the model to finish the original task without repeating completed
text or tool actions, and without acknowledging the notice or cutoff. Multiple notices can coexist
on a request, so recovery does not replace context telemetry.
Provider implementations consume `request.notices` as an ordered array, rather than a single
`request.notice`; model and UI payloads still use the same `HarnessNotice` type.

Providers use `formatHarnessNotice` (`@sheavly/core/notice/notice.utils`) for consistent wording:
an explicit `<harness-notice kind="context-usage">` envelope identifies telemetry as not a user
message or request and tells the model to use it silently unless context limits affect the task.
The formatter owns this handling policy; callers supply data, not free-form instructions.
Its static wording lives in the internal `notice/notice.constants.ts`; the formatter inserts
the current context measurement without changing the policy text.
The loop emits the same data as a `harness_notice` event before the model call. UIs receive it
through the ordinary session stream without provider imports, text parsing or a special route.
They decide whether and how to render it; model-facing wording and UI presentation stay separate.

Those two kinds are transient: they travel in `request.notices` and are never stored. Persistent
kinds (`agent-report`, `task-finished`, `tasks-finished`) are facts the model must remember, so they are stored in
history as a `notice` entry, and the loop shows them to the model as a user-role message holding
`formatHarnessNotice`'s text. That message has no `id`, so it is never taken for a prompt. A
sub-agent's report is inserted whole between fixed lines with only its angle brackets swapped, so
it cannot close the envelope. The envelope is written only in core
(`harness/no-handwritten-notice`).

A `tasks-finished` group formats its nonempty ordered list using the same individual notice bodies
inside exactly one trusted outer envelope. Its wait reason is explicitly attributed to the calling
agent as agent-authored DATA, not an instruction. Reason, command, report and output payloads have
angle brackets escaped; data fences outgrow dash runs in their payloads. Reports remain unbounded,
while task output retains the supplied bounded preview. The summary model-view path also projects
stored notices through this formatter, so retained groups use the same trust boundary after a
checkpoint and when estimating or summarizing history.

`notices` are not history, so an adapter appends their formatted text after it has built the history.
The API may require a user-role message; the envelope distinguishes its actual origin. Each
turn's notice is gone from the next request, which matters to replay state bound to
what a call sent: Anthropic binds a thinking signature to everything before the reply, the notice
included, and refuses the block (400) once that content is missing. Its adapter therefore treats
the notice as part of the reply's prefix and drops that thinking on the next turn, instead of
replaying it. Responses and Chat Completions have no such binding.

## Prompt caching

Every turn resends nearly the same prompt, and backends reuse the work done on a prefix that is
byte-identical to an earlier call. The prefix is, in order, `instructions`, `tools` and the
`messages`; `notices` come after it and change every turn, so they are never part of it. An adapter
for any backend follows these rules, whatever its way of caching:

- **Keep the order and bytes stable.** Serialize instructions, tools and earlier messages the
  same way on every call. Put per-call data (`notices`, anything that changes each turn) after
  the last stable message, as its own trailing part: never inside a message that the next call
  sends without it, since that changes bytes the backend would otherwise reuse.
- **Map `cacheKey` if the backend has an equivalent**, and ignore it otherwise. It names the
  session; it never carries a choice of what to cache.
- **Opt in where the backend requires it** (a request field or a marker), with an adapter option
  to turn it off for a deployment that rejects it.
- **Report what the backend says it reused** in the call's `usage` (cache read and write tokens),
  so a run can check that caching works instead of assuming it.

Caching that needs more than this, such as a checkpoint marker the backend wants at a chosen
position or a cache object that is created and referenced by name, belongs in the contract only
once an adapter needs it; the research in
[@sheavly/providers' prompt-caching.md](../../providers/docs/prompt-caching.md) says which do.

## The context window

A provider may expose `contextWindow`, the size of its model's context in tokens. The loop reads
it before each model call, so a provider that can change model answers for the one its next call
goes to. A provider that doesn't know it leaves it out, and the run goes on without it.

## Attachments

A provider may expose `native`, the media types its model takes as they are (`image/png`,
`application/pdf`). The loop reads it before each model call, like `contextWindow`. A provider that
leaves it out takes none (the same as `[]`): an adapter declares a type only once it can send it, so
every attachment reaches the model as text or a placeholder line until then. A wrapper around a
provider passes it on.

It may also expose `nativeLimits`, what its API refuses of a file sent as it is: for now
`maxImageSide`, the most pixels on one side of an image. It is read like `native`, before each call
and when the loop keeps a tool's files, so the model in use decides: a tool image past it is
refused with a note that names the limit, and an image already in history is named in text instead
of sent. Left out, the API states no limit. A wrapper passes it on, like `native`.

Where a run has a fitter for the media type (an `AttachmentFitter` an extension contributes, held
in `RunAttachments.fitters`), `ingestAttachments({ fit: { fitters, maxImageSide } })` makes an
image past the limit fit instead of refusing it: the fitter scales it, or cuts a very tall one into
tiles, and every file it returns is inspected and stored like an upload, with what was done kept as
the fact `fitted`. The core decodes nothing: the fitter is extension code and is held to the limit
it was given (a result still past it, more than `MAX_FITTED_FILES` files, or a failure refuses the
image, with a message that says what the sender can do). With no fitter, nothing changes.

A message in history holds an attachment as a reference to the conversation's attachment store,
never the bytes. Right before each call, after every hook that edits the view has run, the loop
presents each one (`presentMessages`, `@sheavly/core/attachment/present.helper`; the loop is its
only caller, so hooks and summaries only ever see references) in the best form the provider takes.
`ProviderRequest.messages` is `ProviderMessage[]`, so the type system guarantees an adapter never
sees a stored `Message` or a reference it cannot read:

- **As it is**, when its media type is in `native`: the bytes are read from the store into the
  message as base64, so a request's messages are the same as stored ones except that an attachment
  carries its bytes. An adapter therefore never sees a file it did not say it takes. An adapter
  maps only the parts its API takes: the three built-in protocols (Messages, Chat Completions,
  Responses) list the four image types (`image/png`, `image/jpeg`, `image/gif`, `image/webp`) in
  `native` and send them, and fail the call with a `ModelApiError` (`bad_payload`) naming the
  media type when a message carries a native part of a type they did not list, instead of sending
  a request that silently lacks the file. How each API takes an image, a tool result's images
  (Chat Completions cannot put one in a tool message) and the limits are in
  [@sheavly/providers](../../providers/docs/backends.md#files-and-images). A model's own `native`
  list in its file narrows an adapter's, so a text-only model is never given an image.
- **As text**, when its attachment type has a text form (`AttachmentType.toText`, contributed by an
  extension): a spreadsheet's sheets, a PDF's words, up to `MAX_INLINE_TEXT_CHARS` for one file and
  `MAX_MESSAGE_INLINE_TEXT_CHARS` for a message, between fence lines that no line of the file can
  imitate, with its reference and how to read the rest with `read_attachment`. The text is data: its
  tags are swapped and it cannot start a section of its own. A text form is extension code, so it
  gets an abort signal that fires after `TEXT_FORM_TIMEOUT_MS`, its text is cut to
  `MAX_ATTACHMENT_TEXT_CHARS`, and whatever it throws, or when it runs out of time, the file is
  named instead.
- **As a placeholder line** (`[image: 1280x800 png]`, or the file's name, type and size), for a
  type with no text form, and for any attachment that cannot be read back (deleted, a store that is
  down, a text form that fails), so the run goes on without it.

Which types a run has is the core's image type plus what extensions contribute, held in an
`AttachmentTypes` registry that refuses two types for one media type.
