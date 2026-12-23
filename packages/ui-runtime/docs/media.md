# Media: frames and input

A `media` component (spec [§4.4](../../../docs/ui-framework.md#44-extended-catalogue-optional-per-ui-the-runtime-degrades-them),
[§6.3](../../../docs/ui-framework.md#63-frames-new-proposed-the-live-media-path-575),
[§7.5](../../../docs/ui-framework.md#75-media-input-forwarding-bounded-generic)) is a live picture bound to
a frame stream, which forwards input to its extension. What the runtime does for it, so a UI only
draws, is on this page: what a UI that does not announce media shows, the frames, and the input
(capture, batching and what is never forwarded).

## A UI that does not announce media

No UI announces `media` yet, and the runtime degrades what a UI does not announce: `resolve`
replaces the component with its degradation, a section titled by the alt with the poster and the
note "live view not available here" (the protocol's `degrade`), before it reaches the UI's code.
The view's other controls keep working. A media component that is not valid is shown by its alt.
The conformance fixtures `media/*` pin this, and `media/other-controls-keep-working` sends a
button beside it.

## Frames: `runtime.frames()`

```ts
const runtime = createUiRuntime({ feed, capabilities, sources }); // sources.frames: see below

const stop = runtime.frames().subscribe({ params: { stream, owner }, listener });
runtime.frames().snapshot({ stream, owner }); // { status, frame, version }
stop(); // the last subscriber to leave stops the stream and drops its frame
```

The port is the client's `followFrames`, wired by the app in one line:

```ts
const sources: SourcePort = {
  // ...nodeOutput, nodeEntries
  frames: ({ streams, signal }) => followFrames({ client, id, streams, signal }),
};
```

The runtime never imports the client. `frames` resolves once the server accepted the request,
rejects on a refusal (the stream is then `failed`) and yields `{ header, bytes }`. It is asked for
one stream at a time.

| Rule                           | What it does                                                                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Latest wins**                | One frame is held for each stream, the newest. A frame replaces it; one whose `seq` is not newer is dropped; nothing is queued, so a slow UI sees the latest picture and memory is one frame for each stream however fast the port delivers. Listeners are told at most once for each turn of the event loop. |
| **Decoded once**               | A frame is read once, as untrusted (`decodeFrame`): the header must be the contract's (the stream asked for, a media type of the allow-list, sizes within the caps), the payload a real `Uint8Array` of 1 byte to 2 MiB, and what is kept is a copy. The frozen result is shared by every component.          |
| **Owned streams only**         | An extension's view may follow a stream in its own namespace only (`<extension>.<name>`), and a harness view none; anything else is `unavailable`. The host checks the declaration at write time; this is the second line.                                                                                    |
| **Bounded**                    | At most 4 streams at once (`MAX_LIVE_STREAMS`), counted until the port's iteration settles: a port that ignores the abort keeps its slot, and leaving and following again cannot open more. After 256 frames the loop yields to the event loop. The held frame is dropped when the last listener leaves.      |
| **Nothing after the last one** | The last unsubscribe aborts the request and asks the iterator to stop; a frame that arrives after goes nowhere, and an iterable that arrives after the abort is let go at once. Close and reopen starts afresh: no frame is kept, and the `seq` check starts again.                                           |
| **No failure leaves**          | A port that throws or rejects makes the stream `failed` (the last frame is kept); a frame that throws while it is read, and a listener that throws, are counted in `diagnostics()` (`sourceErrors`, `listenerErrors`) and never thrown on.                                                                    |

**Frames are untrusted bytes.** The runtime never builds a `data:` or `blob:` URL: it hands over
`bytes` and the media type. Whoever draws a frame checks the media type against the allow-list
(`image/jpeg`, `image/png`, `image/webp`) and the first bytes against it, bounds the decoded
size, and hands the bytes to a decoder as hostile input (see "For a consumer of frames" in the
extension's [live frames](../../extension/docs/live.md)). It never writes to `bytes`: every
component of a stream shares them.

The source kind is `{ kind: 'frames', stream }` in the protocol's `sourceRefSchema`. It has a
handler (`openFrames`) and a live conformance fixture (`source/frames`), which the guard test
`source-kinds.test.ts` demands of every kind.

## Input: `runtime.media().mount({ view, id })`

A UI that draws a media component mounts it and gets a session; it disposes the session when the
component unmounts. The session is what a UI draws from (`snapshot()`: the newest frame, whether the
user has captured the component, the kinds of input it forwards) and what it sends gestures to.

```ts
const session = runtime.media().mount({ view: { owner, key }, id: 'page' }); // undefined: not held
session.subscribe(listener); // a store: snapshot() is the same object until something changes

// the user clicked into the picture, or pressed Enter on it: `trusted` is the event's `isTrusted`
session.capture({ via: 'click', trusted: event.isTrusted });
session.send({ input: { t: 'pointer', phase: 'move', x: 0.4, y: 0.7, button: 0, mods } });
session.send({
  input: { t: 'key', phase: 'down', key: event.key, code: event.code, mods },
  legacyCode: event.keyCode,
});
session.release(); // a blur, a click outside
session.dispose(); // the component unmounted
```

The runtime holds these rules, so a UI cannot get them wrong and an extension can lean on them (the
guard tests are in `media/__tests__/`, and the closing guardrail is three files in
`testing/__tests__/`: `media-input-safety.test.ts` (a table of every spelling of Escape in every
state), `media-input-keyboard.test.ts` (every way the component is not captured) and
`media-input-property.test.ts` (random sequences against a model)):

| Rule                       | What the runtime does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Offered kinds only**     | An event is accepted only if the component declared its kind in `input.events`; a component with no `id`, no `input`, or an app with no action port forwards nothing. `mount` itself returns `undefined` when the UI did not announce `media` (its view is degraded, so no input path exists), when the view's owner may not follow the stream (another extension's, or a harness view's: no stream, no session) and when 16 are mounted. `send` and `capture` copy their argument once and check and use the copy, and never throw: `send(undefined)` or an event with a getter that throws is a refusal, and what threw is counted in `diagnostics().errors`. |
| **Wire-valid events**      | An event is parsed once against the wire's schema and the parse is what is used: a position is a fraction of the frame from 0 to 1 (NaN, Infinity and anything outside is `invalid`, never clamped), a key is at most 32 characters, text at most 1,000.                                                                                                                                                                                                                                                                                                                                                                                                        |
| **Capture is the user's**  | `capture` takes the gesture (exactly `'click'` or `'Enter'`) and `trusted` (exactly the boolean `true`, the event's `isTrusted`: `'false'` and `1` are refused); a view cannot capture by itself and a script's event is refused. It needs a component that forwards `key` or `text`.                                                                                                                                                                                                                                                                                                                                                                           |
| **Keyboard only captured** | A `key` or `text` event goes only while the component is captured. A pointer or wheel event needs no capture. The UI suspends its own shortcuts and shows an indicator while `snapshot().captured`.                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **Escape never goes**      | Escape in any spelling (the key or code `Escape` or `Esc` in any case, with stray spaces or controls, in full-width letters, the Escape character, key code 27, Control with `[` or `3`; with modifiers; on key down or up; from an IME; as the character in pasted text) releases the capture and is never queued, captured or not. Keys typed before it still go out.                                                                                                                                                                                                                                                                                         |
| **Batches**                | An event waits at most 50 ms; a batch holds at most 64 events and goes at once when full; at most `maxRate` batches a second (the component's, never above 30), measured on the monotonic clock `timers.now()`; consecutive pointer moves collapse into the last. One batch is in flight; the queue is bounded (the oldest move or wheel turn goes first, then the newest event).                                                                                                                                                                                                                                                                               |
| **Sent as the owner**      | The batch goes to `input.action` as the one generic invocation (`{ view, component, payload?, input }`) of the extension that owns the view, through the action port; a failure is counted (`actionsFailed`) and never shown. A call not settled after `MEDIA_SEND_DEADLINE_MS` (10 s, on the injected timers) is aborted, reported and left, and the next batch goes: an action that never answers cannot wedge the input. A revision that changes the action, its payload or the events offered releases the capture and drops what was queued, so a key typed before the swap is never sent to the new action.                                               |
| **Nothing after the end**  | The session reads the component from the held view for every event. A removed view, a patched-out component, another stream, `dispose()` and `close()` end it: nothing more is queued or sent, the stream is let go, and no listener hears of a frame.                                                                                                                                                                                                                                                                                                                                                                                                          |
| **Bounded**                | At most 16 sessions are mounted at once.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

The UI wires nothing but `createUiRuntime({ timers })` when it wants to drive time itself (a test);
by default the runtime uses `performance.now()` and `setTimeout`.

**Known behaviour: a key can look stuck down.** `release()` (Escape, a blur, a click outside)
flushes the keys typed before it and sends no key-up for a key that was still down, and Escape
itself is never sent. An extension may therefore see a key down with no key-up after a blur: it
should release every held key when a new batch arrives after a gap, when the view goes, or after
its own timeout, or treat the end of the capture as a key-up (the
[extension guide](../../extension/docs/media.md) says so too).

**What the runtime does not do.** It does not synthesise a key-up for a key that was down when the
user released the capture (see above), it does not draw the capture indicator or suspend the UI's own shortcuts (the UI does, from
`snapshot().captured`), and it does not check the extension's policy: what an event may do is the
extension's.
