# The catalogue and `resolve`

What a UI implements and what the runtime does before it is called (spec
[§9.3](../../../docs/ui-framework.md#93-fallback-algorithm-normative-implemented-once-in-the-runtime),
[§11.3](../../../docs/ui-framework.md#113-the-registry-a-ui-fills-compile-time-completeness)).

## `Catalogue<Out>`

A record keyed by every core component type (the keys come from `CORE_COMPONENT_TYPES`, so the
type follows the protocol's catalogue), each a renderer:

```ts
type Renderer<T, Out> = (params: {
  component: ViewComponentOf<T>; // typed per component type
  children(): Out[]; // the rendered children of a container, lazily
  context: { widthClass; render(component): Out }; // render any component: a cell, a kv value, an action
}) => Out;
```

- **Completeness is a compile error.** `defineCatalogue` takes a `Catalogue<Out>`; one without a
  core key does not type-check (`catalogue.types.test.ts` holds that with `expectTypeOf`). A
  JavaScript caller gets a `TypeError` naming the missing keys, so the mistake fails in both worlds.
- **Capabilities are derived.** `capabilitiesOf({ catalogue, surfaces })` lists the extended
  components whose renderer is registered, in the protocol's order. The surfaces a UI draws are not
  derivable from a component table, so the UI passes them; `transcript` is implied.
- **Renderers are own functions.** `defineCatalogue` keeps the catalogue's own keys only, so a
  renderer that is inherited (a prototype, a class instance) counts as missing, and an extended key
  that holds anything but an own function is refused with a `TypeError` naming the key only: both
  fail at definition time, not when something is drawn.
- **Extended renderers are optional** and receive a loosely typed component (`type` and whatever
  else the wire carried): the protocol reserves the names but has no schemas yet.

## `resolve`

`resolve({ node, widthClass })` is the fallback algorithm for a UI that implements the 16 core
components, then the width class's one structural rule:

| Case                                                        | Result                                                                                     |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| a core component that passes its schema                     | kept, its children resolved one by one                                                     |
| an unknown or extended type, or a core one the schema fails | its `fallback` (resolved in turn), else its `alt` as text, else a muted `[type not shown]` |
| any of those with children                                  | the children are never shown: an unknown container may be a future gate                    |
| a `confirm` whose child is unknown                          | the whole `confirm` is replaced: a gate never loses its child and remains                  |
| not an object, nested or large past a view's bounds         | the marker, never a throw                                                                  |

The work is the protocol's `resolveCore`; `resolve` adds the guard (`isJsonWithinBounds`: a view's
size and the JSON depth the protocol checks before any recursive parse, so a hostile value cannot
overflow a stack on any Node build) and the width class. The result holds valid core components
only, which is what makes the UI-side promise: **an unknown component never reaches a UI's code**
(`render.utils.test.ts` records every type a catalogue is called with, over a hostile tree).

**The strings are the wire's raw strings.** `resolve` replaces components, never text: an `alt`, a
`fallback`'s content, a text run or a label reaches a renderer exactly as the wire carried it, an
ESC or OSC sequence and a bidi override included (only the width class changes what is there). **A
renderer MUST draw them as text and never interpret them**: a terminal UI strips or escapes control
characters (use the protocol's text helpers, as the text UI's `viewText` does), a DOM UI sets text
and never markup.

**A view from a newer writer gets here.** A view that holds a component this version does not
know is kept by the protocol (an opaque node: its `type`, `id`, `alt`, `fallback` and `children`;
every other prop dropped) wherever a container holds components, held by the fold, and handed to
`resolve`, which degrades the node: a snapshot, a put and a later patch or put alike (see
[the views store](views-store.md)). An unknown component where only a core one fits (a table
cell, a `kv` value, an action, a `confirm`'s child) is the one case the protocol still refuses
whole. `runtime.resolve(node)` degrades any tree it is handed the same way.

**Width class.** `narrow` hides a table's priority 3 columns and their cells (and a sort that names
one); `medium` and `wide` change nothing. The spec's other responsive rules are drawing (a `kv`
stacking label above value, wrapping), which a renderer reads from `context.widthClass`, or need
components the protocol has not built (`row`, `columns`, `chart`).

**Capabilities and `resolve`.** `resolve` takes one capability, `media: true` (the runtime passes
whether the UI announced it): `media` is the one extended component with a schema and a
degradation rule in the protocol, so it is the one with a native path. For a UI that announced it a
`media` component that passes its schema is kept (at the root or in any stack, section or list);
anything else about it, and every other extended component, degrades as an unknown one does.
`capabilitiesOf` reports what a UI registered, and the native path joins `resolve` for each other
extended component when the protocol builds its schema. So spec §9.3 rule 1 (an extended component
a UI registered is kept) is implemented for `media` only: another registered extended renderer is
not called today. See [Media](media.md).

**`renderTree`** draws a tree `resolve` returned, whose depth `resolve` bounds. It recurses as
deep as the tree, so a hand-built tree of 100,000 levels passed straight to it overflows the stack.
