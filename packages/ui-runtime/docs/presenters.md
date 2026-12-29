# The harness's own items: presenters

A UI built on this runtime gets tool calls, approvals, tasks and usage with no code of its own. The
harness's own entities are already typed on the wire (items, approval requests, nodes, usage), so
nothing is written to the views channel for them. A **presenter** is a pure function that turns one
of them into a view owned by `harness`, written with the same `@sheavly/ui` builders an extension
uses and made core components by `normaliseView`. The result goes where a view goes: the UI puts it
on its surface under its key and draws it with its catalogue, like an extension's.

```ts
import { presentItem } from '@sheavly/ui-runtime/presenters/present-item.utils';
import { presentApproval } from '@sheavly/ui-runtime/presenters/present-approval.utils';

const view = presentItem({ item, context: { node } }); // a PresentedView, or undefined for reasoning
view.owner; // { by: 'harness' }
view.key; // 'tool-call.<item id>'
view.surface; // 'transcript'
view.root; // core components only, valid on the wire
```

A `PresentedView` is `{ owner, key, surface, title?, anchor?, root }`: the header of a view and its
root. Presenters are pure: no I/O, no clock, no state, and they never throw, whatever the item holds.

| Presenter                                       | Takes                                 | Surface      | Key                                          | What it draws                                                                                                                                                                      |
| ----------------------------------------------- | ------------------------------------- | ------------ | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `presentMessage(item)`                          | a `message` item                      | `transcript` | `message.<id>`                               | the reply's markdown as core components; how it ended when it did not end well                                                                                                     |
| `presentToolCall({ item, context? })`           | a `tool_call` item                    | `transcript` | `tool-call.<id>`                             | a card: state and duration, the input collapsed, then the output (below)                                                                                                           |
| `presentRunningToolCall({ started, context? })` | a call that started and has not ended | `transcript` | `tool-call.<id>` (the key its item replaces) | the card with state `running`; a command's output is the `log` bound to its node once the caller knows the node, so it streams while the command runs; `cancel-node` for that node |
| `presentItem({ item, context? })`               | any item                              | as the above | as the above                                 | one of the two by the item's kind; `undefined` for `reasoning`, which is state to resend and never drawn                                                                           |
| `presentApproval(request)`                      | an `ApprovalRequest`                  | `panel`      | `approval.<id>`                              | the real command, its concerns, what a grant keeps, and one answer for each offered option                                                                                         |
| `presentNodeTree({ nodes })`                    | the tree channel's nodes              | `panel`      | `node-tree`                                  | one section of one line for each node (title, kind, state, status), nested by parent                                                                                               |
| `presentUsage({ total, nodes })`                | the usage a client holds              | `status`     | `usage`                                      | the total as `kv`, what it leaves out, and a `progress` for each node whose context window is known                                                                                |

There is no `prompt` surface in the views channel (a prompt is its own request), so an approval is a
`panel` view; its answers go through the typed `answer-approval` route as before.

## The output of a tool call

A command's output is a node's, and a view never holds it. A `run_command` call (or any call that
launched a task) is drawn with a `log` **bound** to the node's output (`source: { kind:
'node-output', node }`, followed while the task runs), and the runtime follows it like any bound
log. The node is the one the call's task names, or `context.node`, which the caller finds in the
tree (the node whose `spawnedBy` is the call). A command with no known node says its output is not
bound; it is never put in the view. There is no link to the node: a UI always shows a link's
destination, which for a node is its internal address, and the output is right there. Any other tool's result is prose and goes through the markdown
rule like a reply. A result or an input the item left out for size says how large it was.

## The harness action table

Every action a presenter emits is one of the closed table the runtime reads (`HARNESS_ACTIONS`,
[actions](actions.md)); a name outside it does not typecheck, and a view that names one gets nothing
sent. The author's payload is static; what a user types is the values and nothing else.

| Action            | Emitted by                                                                  | Payload (static)                                            | Values (typed) |
| ----------------- | --------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------- |
| `answer-approval` | `presentApproval`, a button each                                            | `{ approval, response: { decision } }`                      | none           |
| `answer-approval` | `presentApproval`, `skip_with_message` form                                 | `{ approval, response: { decision: 'skip_with_message' } }` | `{ message }`  |
| `cancel-node`     | `presentToolCall` (a task that runs), `presentNodeTree` (a node that runs)  | `{ node }`                                                  | none           |
| `message-node`    | `presentNodeTree` (an agent that runs or waits), a form in a closed section | `{ node }`                                                  | `{ text }`     |
| `stop`            | no presenter yet                                                            | none                                                        | none           |

## Approvals

- **Exactly the offered options.** The view has one answer for each option of `request.options`, once,
  in its order: `approve`, `allow_session`, `always_allow` and `skip` are buttons (only `approve` is
  primary), `skip_with_message` a form with one line of text behind a section that starts closed, so the
  answer that runs the command is the one that stands out. Each sends a typed `approvalResponseSchema` answer that
  `approvalResponseOfferedBy(request.options)` accepts. Nothing in the request's text (the command, a
  concern) can add an option: they are drawn as `code` and `text`, never as components that act.
- **A cut approval offers skips only.** The tree channel stores a request whose command did not fit
  with `options: ['skip', 'skip_with_message']` and a first concern that says so; the view offers
  exactly those. When the presenter itself cannot show the whole request (the command over
  `MAX_SHOWN_COMMAND_CHARS`, more than `MAX_SHOWN_CONCERNS` concerns, a cut line) it says so and
  drops `approve`, `allow_session` and `always_allow` from what it offers, so a command nobody was
  shown whole cannot be run or granted from the view.
- **The command is unambiguous.** It is shown in a `code` component exactly as it will run, except
  that a character that could hide something (control, bidi, zero-width, tag, a space that is not
  U+0020, a lone surrogate, a variation selector) is shown as its code point between `⟦` and `⟧`,
  and the marks themselves are escaped, so a command cannot forge one. A line saying how many were
  escaped is next to it. Nothing is removed silently.

## What a model wrote is data

Every string of an item (a reply, a tool's name and description, a result, a command, a concern, a
node's title and status) is untrusted. Markdown goes through the host's rule, which removes what
could hide something and makes components. Anything else goes through `shownText`: bounded, with the
escape above, and a cut is said (`The command is cut: 16000 of 20000 characters are shown.`). Lists
and trees are bounded too (concerns, nodes, depth, context windows) and say how many were left out.
A reply the markdown rule refuses (past a cap) is shown as plain text with a note, not failed. If
even that does not fit the wire, the view says the item could not be shown; a presenter never throws.

## An item that is not what it claims to be

A presenter's contract is a view, whatever it is given. An item that was not parsed may hold a
cycle, a `BigInt`, a `toJSON` or a getter that throws, an input that is a function, 100,000 levels of
nesting, or no text, name or id at all, and reading it throws. Every exported presenter goes through
one guard (`presentSafely`): when the presenter throws, the answer is a view that says the item could
not be shown, keyed by the item's id when that is a string (`<kind>.unknown` when it is not). An
approval is the one presenter with a fallback of its own, and it can only offer less: a request that
cannot be shown is offered as a view with a single `skip` button when its id is a string and its
options include `skip`, never to run or grant it, and with nothing to answer when it is not.
`presentItem` answers `undefined` for reasoning and only for reasoning.

## A UI that is not built on this runtime

A native or non-TypeScript UI does not get presenters by implementing the catalogue alone: it
**reimplements them** from this page, including the markdown of a reply, the escape rule, the rule
that an approval offers exactly its options, and the closed action table. The typed wire data
(items, approvals, nodes, usage) stays the source of truth, and a presenter only derives a view from
it. The fixtures (`presentedFixtures()` in `testing/presenter-fixtures.fake`) are stored entries, so
a reimplementation can check itself against the same inputs.

## What holds it

- `presenters-guard.test.ts` keeps the presenters to public builders, protocol types, the name of a
  harness action as a type and `normaliseView`, with no I/O, clock or dynamic code, and checks that
  every harness action a presented fixture emits is in the closed table with arguments it takes. Each
  check has failing cases. Review keeps what a test of the source text cannot: a specifier built at
  run time.
- Each presenter has tests on stored fixtures (a reply, reasoning, a command, a result left out, a
  launched task, an edit, an interrupted call, an approval, a cut approval, a tree, usage) and on
  hostile and oversized input, and on each shape of malformed item above (a time test holds the task
  tree to a time in proportion to its size: 100,000 siblings against 10,000, in one run).
- Not here: moving the terminal's own renderers onto the presenters (one later issue for each), a
  diff presenter, and extended components (`tree`, `metric`, `diff`), which update their presenter in
  the same change that adds them.
