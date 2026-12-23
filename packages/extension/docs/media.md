# A live view: the `media` component

An extension with a picture that changes (a browser page, a camera, a chart it redraws) shows it
as a **`media` component** bound to a frame stream, and receives the user's pointer, wheel and
keyboard input as one action. Every UI that draws media shows it live; every UI that does not
shows the view's other controls and a still picture, so no UI needs code for your extension. The
design is [the UI framework spec](../../../docs/ui-framework.md) §4.4, §6.3 and §7.5, and this
page is what you write.

## Declare it

```json
{
  "name": "browser",
  "serves": { "actions": ["navigate", "page-input"] },
  "ui": {
    "views": ["browser.page"],
    "surfaces": ["panel"],
    "streams": ["browser.page"],
    "proposed": ["media"]
  }
}
```

`proposed: ["media"]` is the opt-in: `media` is a proposed component, and a view that holds one
without it is refused as `proposed_not_opted_in`. The stream must be declared in `streams`
(`undeclared_stream`), and the action its `input` names must be one the extension serves
(`undeclared_action`). All three are checked at every `context.ui` call, before anything is written.

## The sketch: the browser view

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';

const Page = ({ title, url, loading, poster }: PageState) =>
  ui.section(
    {
      title: title || url,
      actions: [ui.button({ id: 'back', label: 'Back', action: 'navigate' })],
    },
    ui.link({ to: { url } }),
    loading && ui.text({ content: 'loading', tone: 'info' }),
    ui.media({
      id: 'page',
      source: { kind: 'frames', stream: 'browser.page' },
      poster, // an attachment you refresh now and then: what a replay and a degraded UI show
      alt: `Live view of ${title}`,
      aspect: { w: 1280, h: 800 },
      input: { action: 'page-input', events: ['pointer', 'wheel', 'key', 'text'], maxRate: 30 },
    }),
    ui.form({
      id: 'go',
      fields: [{ kind: 'text', name: 'url', label: 'Address', format: 'url', required: true }],
      submit: { label: 'Go', action: 'navigate' },
    }),
  );

context.ui.put({
  key: 'page',
  surface: 'panel',
  title: 'Browser',
  kind: 'browser.page',
  view: Page(state),
});

const frames = context.live.frames('browser.page'); // push screencast frames: see live.md
```

In a terminal that does not draw media the user sees the title, the address link, the poster, the
line "live view not available here" and the Back and Go controls, which work. In the web UI the same
view is the live page, clickable and typeable. `presence` tells you which it is:
`context.ui.presence().components.has('media')` (see [Views](ui.md#which-uis-are-attached-presence)).

## The input action

The runtime batches the user's input and sends it to the action named in `input.action`, as
`invocation.input`. Validate the invocation with `mediaInvocationOf` (`@sheavly/ui`):

```ts
import { mediaInvocationOf } from '@sheavly/ui/invocation/invocation.validator';

const request = mediaInvocationOf(); // { view, component, payload?, input }
// input: at most 64 events, in order: { t: 'pointer' | 'wheel' | 'key' | 'text', ... }
```

- `pointer` (`phase` `down`, `up` or `move`, `x` and `y` from 0 to 1 of the frame, `button`, `mods`),
  `wheel` (`x`, `y`, `dx`, `dy`, `mods`), `key` (`phase`, `key` and `code` as a browser spells
  them, `mods`) and `text` (an IME result or a paste, at most 1,000 characters).
- **Positions are fractions of the picture**, never pixels of the UI: multiply by the real viewport.
  A position that is not finite or lies outside 0 to 1 is refused by the schema before you see it.
- **Batches are bounded**: at most 64 events, at most `maxRate` (30 at the most) batches a second,
  and consecutive pointer moves are collapsed to the last one. A batch of several events is the
  order the user did them in.
- **Escape never reaches you.** The user releases the capture with Escape (below), so no `key`
  event spells it (Control with `[` or `3`, which a terminal reads as Escape, included) and no
  `text` event holds the Escape character or any other control character but a tab and a line
  feed (U+0080 to U+009F too): a batch with one is not valid.
- **The host holds this even when your schema is lax.** The JSON Schema of the contract cannot say
  "no spelling of Escape", and a token holder can post any body to your action, so before your
  handler runs the host checks every request body whose `input` is an array with at least one
  object tagged `pointer`, `wheel`, `key` or `text` against `mediaInputBatchSchema`, and refuses
  the request as `invalid_request` when it fails. The host reads the body once into a copy
  (`structuredClone`) and the check, your schema and your handler all use that copy; a body that
  cannot be copied as data, or has an own `__proto__` key, is refused too.
  **What the check looks at, exactly:** only the top-level field `input`, and only when it is an
  array holding at least one object tagged `t: 'pointer'`, `'wheel'`, `'key'` or `'text'`. Such an
  array that is not a valid media batch is **refused, whatever your action means by it**: a chat
  payload like `input: [{ t: 'text', ... }]` is rejected, so give a non-media field another name.
  A media batch under any other field (`events`, `payload`), inside a JSON string or in a nested
  array is not a media batch to the host and is yours to validate with `mediaInputBatchSchema`.
  An `input` of any other shape (a string, a number, an object, an empty array, an array of
  untagged things) is not looked at, so an ordinary action with such a field is not affected. You
  still declare the schema yourself (`mediaInvocationOf`), for your types.
- **A slow handler can overlap the next batch.** The runtime aborts an input call after 10 s
  (`MEDIA_SEND_DEADLINE_MS`) and goes on to the next batch, while the host lets an action run for
  30 s (`ACTION_TIMEOUT_MS`): a handler that ignores its signal may still be finishing the
  aborted batch while a later one runs beside it. Make an input handler quick, or serialise it
  yourself, and honour `signal`.
- **Keyboard input only comes while the user has captured the view** (clicked or pressed Enter in
  it, with a visible indicator). Pointer and wheel input do not need it. A `key` or `text` event
  therefore means the user chose to type into your page.
- **It is hostile input anyway.** The runtime is the user's UI, but an action is callable by
  anything holding the token. Apply your own policy to what an event may do (the same URL policy as
  an agent's browser action: a typed address is navigated to only if the policy lets it), bound the
  work one batch costs, and never act on a position or a key you did not offer. A `key` up that
  never arrives (the user released the capture while a key was down) is yours to expect: release
  held keys when the pointer or the view is gone.
- **Known behaviour: a key can look stuck down.** When the user ends the capture (Escape, a blur
  or a click outside) the runtime sends the keys typed before it, but no `key` up for a key that
  was still down, and Escape itself never comes. Treat the end of the capture as a key up: release
  every held key when a new batch arrives after a gap (more than a second with no batch is a safe
  gap), when the view is removed, or after your own timeout.

## Frames are untrusted bytes for the UI too

You push frames with [`context.live`](live.md); the host checks the signature, the size and the
declared pixels. A UI that draws them still decodes them as hostile input (see "For a consumer of
frames" in that page). Frames are latest-wins and never stored: a UI that was away sees the poster,
so refresh it when the page changes in a way a replay should show (at most about once in ten
seconds, and on navigation).

## Test it without a UI

```ts
import { mediaInvocationOf } from '@sheavly/ui/invocation/invocation.validator';

mediaInvocationOf().parse({ view: 'page', component: 'page', input: [{ t: 'text', text: 'hi' }] });
```

`validateView` (`@sheavly/ui/testing/views.fake`) accepts the view and `renderText` shows what a UI
that does not draw media shows.
