# Media: frames and input

A `media` component (spec [§4.4](../../../docs/ui-framework.md#44-extended-catalogue-optional-per-ui-the-runtime-degrades-them),
[§6.3](../../../docs/ui-framework.md#63-frames-new-proposed-the-live-media-path-575),
[§7.5](../../../docs/ui-framework.md#75-media-input-forwarding-bounded-generic)) is a live picture bound to
a frame stream, which forwards input to its extension. What the runtime does for it, so a UI only
draws, is on this page: what a UI that does not announce media shows, and the frames.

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
