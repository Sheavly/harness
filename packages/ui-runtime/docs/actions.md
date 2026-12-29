# Actions and local state

A button, a form, a choice, a `confirm` and a table's paging each name an `ActionRef` (spec
[§7.1](../../../docs/ui-framework.md#71-actions)). The runtime turns one gesture on one of them into
the one generic invocation the owner of the view expects, keeps what each component's action is
doing, and keeps what the user changed in the view meanwhile. A UI draws the state and sends the
gestures; it never builds an invocation and never names an extension.

```ts
const runtime = createUiRuntime({ feed, capabilities, actions }); // actions: ActionPort, optional

const result = await runtime.actions().dispatch({ view, id }); // a button, a form, a choice, a table
await runtime.actions().confirm({ view, id: confirmId }); // the confirming gesture of a confirm
runtime.actions().state({ view, id }); // { status: 'idle' | 'pending' | 'error', error?, fieldErrors }
runtime.actions().subscribe({ view, id, listener }); // called when that state changes

runtime.local().fill({ view, id, field, value }); // what the user typed into a form's field
runtime.local().read({ view, id }); // what the component shows now, edits laid over the view's own
```

`view` is `{ owner, key }` as `runtime.views()` gives it, and `id` a component's id. A `dispatch`
never rejects: it resolves with what it came to.

## The port: `ActionPort`

The runtime never imports `@sheavly/client`, so the app wires what it needs, as it does the `ViewFeed`
and the `SourcePort`:

```ts
type ActionPort = {
  extension(params: {
    extension: string;
    action: string;
    body: ActionInvocation;
    signal: AbortSignal;
  }): Promise<unknown>;
  harness(params: { call: HarnessCall; signal: AbortSignal }): Promise<unknown>;
};
```

An app wires it from the client in a few lines (this package ships no adapter, and so no client code):

```ts
actions: {
  extension: ({ extension, action, body, signal }) =>
    client.extension({ id, name: extension }).call(action, body, { signal }),
  harness: ({ call, signal }) => harnessCall({ client, id, call, signal }), // a switch over HarnessCall
},
```

- **Resolve with the answer, reject on failure.** The answer is opaque and the UI shows none of it:
  the extension updates the UI by changing the view. A rejection is read for its status and nothing
  else (see "What a failed action shows").
- **The port owns the deadline.** The package has no timers, so a port that never settles holds its
  slot (the runtime allows `MAX_PENDING_ACTIONS`, 16, in flight). `signal` is aborted when the runtime
  closes: the port must stop and release what it holds.
- **Where this differs from the spec.** §11.1 sketches positional parameters; here every method takes
  one params object, as every function of this repository does.

## What a gesture comes to

`dispatch` decides before it touches anything. Each refusal is a value, and the port is not called:

| `reason`                 | When                                                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `unknown_component`      | the view or the id is not held, or the component is one the fallback algorithm hid                           |
| `not_interactive`        | not a gesture this component takes: a text, a table with no such action, a page that is not `next` or `prev` |
| `confirm_required`       | a component a `confirm` holds, a `confirm` itself, or a `danger` button outside one: use `confirm`           |
| `pending`                | that component's action is in flight: a second click sends nothing                                           |
| `busy`                   | `MAX_PENDING_ACTIONS` actions are already in flight                                                          |
| `no_port`                | the app gave no port; the component shows `action not available`                                             |
| `invalid`                | a form's or a choice's values break a constraint, or the invocation does not fit the wire                    |
| `unknown_harness_action` | a harness view named something the closed table does not hold, or arguments it does not take                 |
| `closed`                 | the runtime was closed                                                                                       |

Otherwise the component turns `pending` (a UI disables it, and the runtime refuses edits to a form
that is sending), the call is made, and the result is `{ sent: true, outcome: 'ok' }` or
`{ sent: true, outcome: 'failed', error }`. A form is sent with what the local state holds, a
choice with `selected` (or what the local state holds), a table with `page: 'next' | 'prev'` or
`sortBy: <column key>`.

**Confirm.** A `confirm` wraps one interactive child. `dispatch` on the child, on the confirm or on a
`danger` button that stands in no confirm is refused as `confirm_required`: the host refuses such a
button in a view it checks, and the runtime refuses it at dispatch for a harness view the host never
checked. `confirm({ view, id })` is the confirming gesture: it sends the action of what the confirm
holds (the invocation names the child, as the spec says), once. Each send needs its own `confirm`, and
a confirm shows the state of the component it holds. A UI shows the title and message and requires
its own explicit gesture before it calls `confirm`.

## Who an action reaches

The routing input is the owner the host stamped on the held view (`ResolvedView.owner`) and the
action reference's `name`, which the wire schema holds to a name. An extension's view reaches
`port.extension({ extension: owner.extension, action: name, body })`, whatever the action is named
(an extension's action called `stop` is still the extension's), and a harness view reaches the closed
table below or nothing. A payload, a value, a component's props or a forged body never pick the
extension: a reference that names one fails the wire schema and its view is never held, and the same
words in a `payload` are plain data copied into the invocation. A `ViewRef` a UI makes up finds only
a view the runtime holds under that owner.

The invocation is `{ view: <the view's key>, component: <the authored component's id>, payload?,
values? }`, checked against the wire's own bounds before it leaves. A component that stands in for a
component this version does not know (an opaque node with a `fallback`) dispatches as the authored
one: `component` is the opaque node's own id when it has one. A child the fallback algorithm hid
(an unknown container's children) is not in the index, so it can never be dispatched.

### The harness table

A harness view reaches the four actions that have a route today, each with its arguments checked
exactly (an extra key, a wrong type or a value where none is taken is refused):

| Action            | `payload` (the author's)                        | `values` (the user's)  | `HarnessCall`                  |
| ----------------- | ----------------------------------------------- | ---------------------- | ------------------------------ |
| `answer-approval` | `{ approval, response }` (an approval response) | none, or `{ message }` | `{ name, approval, response }` |
| `cancel-node`     | `{ node }`                                      | none                   | `{ name, node }`               |
| `message-node`    | `{ node }`                                      | `{ text }`             | `{ name, node, text }`         |
| `stop`            | none (or `{}`)                                  | none                   | `{ name }`                     |

An `answer-approval` whose payload response is `{ decision: 'skip_with_message' }` takes the one
value `message` (a form's text field), which becomes the response's message; any other response is
sent whole from the payload, with no values. A field never picks the decision.

The node of `message-node` always comes from the author's payload and only the text from the user's
values: a form field called `node` cannot pick the target. The names are `HARNESS_ACTIONS`; the
spec's fifth action, `answer-prompt`, has no route to call and so is not in the table. The app maps a
call to the client's typed call (`answerApproval`, `cancelNode`, `messageNode`, `stopPrompt`) in the
port it wires.

## Forms and choices

A form's values are checked before anything is sent, by the protocol's constraint language, the same
function and the same fixed words every runtime uses (`required`, `at most 64 characters`, ...). A
message for any field means nothing is sent and the component's state says which field and why
(`fieldErrors`); the message never repeats the value. The values sent are the form's own fields that
were **given**: an empty text, a cleared number and `null` are left out (a `false` toggle, a `0` and an
empty list are given), and a name the form does not have is never sent.

A choice's selection must name options, each once, as many as the choice takes (exactly one when it
is not `multiple`). The words are the protocol's (`select at least 1`); the `simulate` oracle of
`@sheavly/ui` says `choose at least 1` for the same rule, and a test holds the two to the same
decisions. The values are `{ selected: [...] }`.

After a **successful** submit the form's edited values are cleared, since the extension owns what the
view shows now (otherwise a "send message" form could never empty itself); after a failure or a local
refusal they are kept. The values are cleared before anyone is told the form is idle, so a listener
that submits it again from inside that notification sends the fresh values. The spec is silent on
this.

## Tables

Paging sends the reference's `payload` alone (no `values`) and `component` is the table's id. A sort
through `paging.sortAction` sends `values: { by: <column key>, dir: 'asc' | 'desc' }`, reversing the
direction when the view's own `sort` is already ascending by that column. The spec says nothing on
either shape: this is what the interaction fixtures record. A table with no `sortAction` sorts
locally (below).

## What a failed action shows

Only fixed messages reach a screen, never the server's own text:

| What the port rejects with                       | `error`                                     |
| ------------------------------------------------ | ------------------------------------------- |
| a status of 404                                  | `action not available`                      |
| a status of 400                                  | `invalid input`, and on each field it names |
| any other status, no status, a value of any kind | `action failed`                             |

A rejection is read as an object with a numeric `status`: an own data property, never a getter, so a
hostile object cannot run code or throw into the runtime. A rejection that cannot even be read (a
proxy whose trap throws, a revoked one) is a failed action like any other, and the throw is counted as
`errors`; nothing about it leaves a component pending or a slot taken. Only a 400's message is read, and only for
the names of this form's fields: the extension's issues arrive as one line (`values.title: ...;
values.count: ...`) and the runtime takes the field names from it, bounded in length and in issues.
A `; ` inside an issue's own text can split it wrongly, which costs a field that is not named, never a
wrong one; precise issues would need the server to send them structured. A field's error is cleared
when the user edits that field.

## Local state

`runtime.local()` holds what the user changed, per view and component id (spec
[§7.2](../../../docs/ui-framework.md#72-local-state)): a form's edited fields, a choice's picks, a
collapsible section's open state and a table's local sort. Only what differs from the view is kept,
so a component nobody touched holds nothing, and nothing in it is ever sent unless submitted.

- **Dirty.** A field is edited once the user set it, even to the default's value, and stays edited
  until `reset` or a successful submit. The value shown is the edited one, else the field's current
  default: a later `put` that changes the default of an unedited field updates it and of an edited
  field does not.
- **Reconciliation.** State survives a put, a patch or a snapshot that keeps the component's id and
  kind. It is dropped when the id is gone, the kind changed, the field is gone or changed kind, a
  select's value is no longer an option, a sort's column is gone, or the view is removed (a view put
  again under the same key starts clean). A multiselect keeps the picks that are still options.
- **Reads.** `read` answers one object until what it says changes, so it is a store snapshot, and
  `subscribe` tells a listener of each change once. A component with no local state reads `{ kind:
'none' }`.
- **Writes.** A write that cannot apply is refused with a reason (`unknown_component`, `wrong_kind`,
  `unknown_field`, `invalid_value`, `not_local`, `pending`) and never throws. Stored text is cut one
  character past what its field takes, so validation can still say it is too long, and a value a field
  cannot hold (an object, a number for a text) is refused.
- **Pending.** A component whose action is in flight is not edited: its writes are refused.

## Bounds and races

- At most `MAX_PENDING_ACTIONS` requests are in flight, one for each component. The cap bounds what a
  view full of buttons can make a UI send.
- A view that is put again while an action is in flight keeps the pending state of the components it
  still has, as the kind of component they were, and the answer applies to them. A component that is
  gone, or whose id came back as another kind, drops its state and the answer is shown nowhere; a view
  removed and put again starts clean, and the answer of the old one never applies to the new one. The
  request of a component that is gone keeps its slot until it settles, so removing components cannot
  raise the number of requests in flight. The id stays taken too: a component put back under the id
  of one whose request is still in flight reads `idle`, but a gesture on it is refused as `pending`
  and its fields are not edited until that request settles, so a component never has two requests in
  flight.
- However a request ends, its slot is given back before anyone is told the answer, so a listener that
  sends again from inside that notification finds the slot free, and its component is not left
  pending. A counter or a listener that throws is counted and never turns a dispatch into a
  rejection.
- A UI that unmounts a component while its action is pending does not abort it: the state belongs to
  the runtime. Only `runtime.close()` aborts, and publishes nothing after.
- `runtime.diagnostics()` counts `actionsRefused` and `actionsFailed`, and `errors` for a rejection it
  could not read; counts only.

## Proving a UI

The interaction fixtures (`interactionFixtures()`, `runInteractionConformance`) hold what a UI sends:
the exact call that reaches the port for each gesture, the fixed messages, and the owner an action
reaches. A UI with its own input wires `interact` and `sent` of its mount to its own events (the text
UI's mount performs each gesture through the runtime), and the same fixtures run against it. See
[the author's guide](ui-authors-guide.md).

## Not here

- A way for a catalogue renderer to reach `dispatch` and `local` through its `RenderContext`: a
  binding exposes them to its components its own way (hooks, in a React binding).
- The `answer-prompt` harness action, and an `abortPending` that aborts the requests in flight
  without closing the runtime.
- Local state of a tree, tabs, a log's scroll or media capture: the components that have them are not
  built.
