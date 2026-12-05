# Testing a view without a UI

`@sheavly/ui/testing/*` are fakes for an extension's tests (spec §10.6): they call the same
`normaliseView` the host does, so a test fails where the host would, and it needs no UI.

```ts
import { renderText, validateView } from '@sheavly/ui/testing/views.fake';
import { simulate } from '@sheavly/ui/testing/simulate.fake';

expect(validateView(run(state))).toEqual([]);
expect(renderText(run(state))).toBe('## Tests\n  [####----] 50% tests (running)\n  [Rerun failed]');

const invocation = simulate({ root: run(state), key: 'run' }).click('rerun'); // an ActionInvocation
await rerunFailed.handler({ input: invocation, signal }); // drive the action directly
```

## `validateView(view)`

The issues the host would find: the view is normalised and checked against the wire, and an
empty list means it is accepted. It never throws on JSON data (a view is plain JSON), and code of
the author's that throws when the view is first read (a getter, a Proxy trap, a `toJSON`) is
refused at `root` ([normalisation](normalisation.md)). The
host's checks that need the extension's
manifest (declared actions, view kinds, surfaces, `danger` only inside a `confirm`) are the host
wiring's (#679) and are not here, so it takes no manifest (spec §10.6 shows one); they join it
when that lands.

## `renderText(view)`

`viewText` of the **normalised** tree: the canonical text of what a UI receives, with a raw log
line already runs. A `log` is cleaned by the normaliser; the other strings (`text`, `kv`, a
button's label, a section title) pass through normalisation as written, and `viewText` escapes
them in what it prints, as each UI does when it draws them. It throws an `InvalidViewError` (with the issues) for
a view the host would refuse: a test asks for the text of a view that is meant to be valid.

## `simulate({ root, key })`

(One params object, where the spec text writes `simulate(view, key)`: the repo's rule for a
function with more than one input; `invocationOf({ payload, values })` is the same.)

A view as a user would use it. `key` is the view's key, the `view` of every invocation. The view
is normalised first (an `InvalidViewError` if the host would refuse it). Each interaction returns
the exact `ActionInvocation` the runtime sends (`{ view, component, payload?, values? }`, parsed
with the protocol's schema, with the id of the authored component and the action's static
payload), or throws a `SimulationError` with a code and a message that names the component, never
a value:

| Interaction              | What it does                                                                                                                                                                                 | Refused as                                                                                                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `click(id)`              | a button, also in a section's or a table row's actions                                                                                                                                       | `unknown_component`, `not_interactive`, `wrong_kind`, `confirm_required`                                                                           |
| `fill(id, field, value)` | sets one field of a form; the form keeps it                                                                                                                                                  | `unknown_field`, and as above                                                                                                                      |
| `submit(id)`             | a form with what was filled and the fields' defaults (a toggle off, a multiselect with nothing); the values are validated as a UI does, with the language's messages                         | `invalid_values` (`name: at least 2 characters`), and as above                                                                                     |
| `choose(id, values)`     | a choice: option values, exactly one unless it is `multiple`, within its `min` and `max`; sent as `values: { selected: [...] }`                                                              | `invalid_values`, and as above                                                                                                                     |
| `confirm(id, values?)`   | the confirming button of a `confirm`, which sends its child's action, as the child (`component` is the child's id); a form child with the values filled so far, a choice child with `values` | `invalid_values` (values for a button or form child, none for a choice child, or values a form or choice would refuse), `wrong_kind`, and as above |

A control inside a `confirm` is sent only by `confirm(id)`: `click`, `submit` or `choose` on the
child throws `confirm_required` naming the confirm. (A user presses the confirm, which dispatches
the child; the child is not pressed on its own.) `fill` works on a form inside a confirm, since the
form is shown there. Table paging and sort actions and a `form`'s cancel are not simulated yet.

## Outside consumer

`testing/__tests__/outside-consumer.test.ts` writes a view author's code in a temporary directory
outside every package, linked to the public packages only, type-checks it under the repo's compiler
options, and runs it: builds a view, normalises it, renders its text and simulates a click. A
subpath the `exports` do not expose fails there instead of passing because a relative path worked
inside the monorepo.
