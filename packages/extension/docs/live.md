# Live frames: `context.live`

An extension that has a picture that changes (a browser page, a camera, a chart it redraws) streams
it to the UIs that follow the conversation with `context.live`. A UI shows the newest frame it has;
nothing is stored, so a UI that was away sees no frame it missed, and what replays is the poster a
view keeps.

## Declare, open, push, close

A stream is declared in the manifest, namespaced like a view kind, and an extension that declares
none cannot open one:

```json
{ "name": "browser", "ui": { "streams": ["browser.page"] } }
```

```ts
const stream = context.live.frames('browser.page'); // from a tool, a hook or background work
const result = stream.push({ bytes, mediaType: 'image/png', width: 1280, height: 720 });
// result is 'sent', or 'dropped' when the stream already passed 30 frames in the last second
stream.close();
```

`frames(name)` refuses (`ExtensionLiveError`, its `failure`): `undeclared` for a name the manifest
does not list, `already-open` for a stream that is open, `budget-exceeded` when the conversation
already has four streams open (every extension together), `not-activated` before the host checked
the extension's contributions, `deactivated` after it stopped it, and `no-sink` when the app gave
the host nowhere to send frames.

## What the host checks before it forwards a frame

Everything an extension passes is hostile input. `push` copies first, checks the copy and sends the
copy: it reads the object once, takes `bytes` into a fresh `Uint8Array` the host owns, and judges the
size, the signature and the type on that copy and its own length, never on the object the extension
holds (a subclass that lies about its `byteLength`, a view whose bytes change, a buffer the
extension writes to after `push` returns cannot make the check and the frame differ). Only a real
`Uint8Array` over an `ArrayBuffer` passes (a `Buffer` does; a view of a `SharedArrayBuffer`, a
proxy, an array-like and a `DataView` are `not_bytes`), and only the bytes of its own window. A
refused frame throws `ExtensionLiveError` with `failure`
`invalid-frame` and a `problem` that names the part and never a value:

| `problem`                 | When                                                                                                             |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `unreadable`              | what was pushed is not an object, or a member of it throws                                                       |
| `unknown_field`           | any member besides `bytes`, `mediaType`, `width` and `height` (a `stream` or `at` of its own)                    |
| `media_type`              | not `image/jpeg`, `image/png` or `image/webp`                                                                    |
| `not_bytes`               | `bytes` is not a `Uint8Array`                                                                                    |
| `empty`                   | no bytes                                                                                                         |
| `too_large`               | more than 2 MiB                                                                                                  |
| `media_mismatch`          | the first bytes are not those of the declared type: the PNG signature, the JPEG start `FF D8 FF`, `RIFF....WEBP` |
| `bad_width`, `bad_height` | not a whole number from 1 to 16,384                                                                              |

The signature check reads the first bytes only: whoever draws the frame still decodes it as hostile
input. The stream's name in the frame is the one from the manifest, never the one in the call; the
sequence number and the time are the host's. The sink receives the copy that was checked, so the
extension may reuse its buffer at once. The `at` of a frame is the host's WALL clock when it took
the frame (the app's `now`); the extension supplies neither it nor `seq`.

## For a consumer of frames

A frame's bytes, `width`, `height` and `mediaType` are the extension's CLAIMS; its `seq` and `at`
are the host's (the host numbers every frame and stamps its own wall clock, the extension supplies
neither). The signature check proves only the first bytes, so a JPEG may carry trailing HTML, and
`width` and `height` are not what the image holds. A consumer therefore bounds the decoded size
itself, never builds a `data:` or `blob:` URL from the header's `mediaType` unless it is in the
allow-list and the bytes are checked again, and never writes a frame anywhere.

## Rate, and what stops a stream

At most 30 frames pass per stream in any second of the app's MONOTONIC clock
(`ExtensionLiveOption.monotonic`, which never goes back; a step of the wall clock changes neither
the limit nor what a flood gets through); the
excess is dropped, never queued, and counted (`stream.dropped()`). Every pushed frame takes a
sequence number, dropped ones too, so a subscriber sees a gap. A dropped frame is not retried: push
the next one, or the same one again, when it still matters.

`close()` frees the slot and a pushed frame after it throws `closed`. When the host stops an
extension it closes every stream it had open, and every later call throws `deactivated`. The sink is
the app's code: whatever it throws, or the promise it returns rejecting, goes to the reporter the
app supplied and is never rethrown into the extension.

## What it cannot do

The host checks the signature, the size and the declared pixel sizes, not that the bytes are an
image or that the picture is the size said. Nothing here keeps a frame: the module never imports
storage.

The frame wire has no heartbeat, and nothing here or in the transport bounds how long a follower
may sit silent. A client that connects and then dies without a trace, or only holds its socket,
keeps one of a conversation's 16 follower slots until the transport notices (about the operating
system's TCP timeout, an estimate that is not measured), so a holder of the token can take every
slot and the real UI is then refused as `too_many_subscriptions`. The cap protects memory (at most
16 followers of 4 streams of 2 MiB each), not access. The fix, a dead client noticed within a
bounded time, belongs to issue #825; no keepalive or idle timer is added here.

**Known limits.** The web gateway's token scanner holds back, until the next write, the last bytes of
a write that equal the first bytes of the backend's token (at most the token's length minus one,
with no timer). A whole frame is never held (it is over 100 bytes), but the newest frame can stay
invisible to the page until the next one arrives when it ends in such bytes (in practice a WebP
whose last byte equals the token's first byte; a PNG ends in `0x82` and a JPEG in `0xD9`). No idle
flush is added on purpose: a flush on a timer would let a compromised backend split the token across
chunks with a delay and slip it past the scanner. The rate limit belongs to the stream, not to a
handle: closing and opening a stream again does not reset its window.

A view binds a stream with a `media` component (`source: { kind: 'frames', stream }`), which also
forwards the user's input to one of the extension's actions: see [the media guide](media.md).
