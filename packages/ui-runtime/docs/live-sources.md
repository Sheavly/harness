# Live sources

A `log` can bind to a node instead of carrying lines (spec
[§6](../../../docs/ui-framework.md#6-live-sources-data-binding-by-reference)): the view holds only a
reference (`{ kind: 'node-output', node }` or `{ kind: 'node-entries', node, types? }`), so no
output ever enters a view entry. The runtime follows the node while a UI listens and keeps the
last lines; the UI draws them.

```ts
const runtime = createUiRuntime({ feed, capabilities, sources }); // sources: SourcePort, optional

const stop = runtime.live().subscribe({ params: { source, owner, tail }, listener });
runtime.live().snapshot({ source, owner, tail }); // { status, lines, version }
stop(); // the last subscriber to leave stops the source
```

## The port: `SourcePort`

The runtime never imports the client, so the app wires what it needs, as it does the `ViewFeed`:

```ts
type SourcePort = {
  nodeOutput(params: { node: string; signal: AbortSignal }): AsyncIterable<Uint8Array>;
  nodeEntries(params: {
    node: string;
    types?: readonly string[];
    signal: AbortSignal;
  }): AsyncIterable<{ type: string; text: string }>;
};
```

- **Bytes.** Output is a stream of `Uint8Array` chunks that may cut a character or a line
  anywhere. A source that has text encodes it, once for each chunk.
- **Pull.** The port is an `AsyncIterable`: the runtime reads the next chunk when it is ready for
  it, so a slow runtime holds a source back instead of making it buffer.
- **Stop.** `signal` is aborted when the last subscriber leaves or the runtime closes. The source
  must stop and release what it holds. The runtime also asks the iterator to `return`, without
  waiting for the answer (a source that never answers must not hold the caller), and counts a
  failure to stop as a `sourceErrors`. It cannot make a source obey: a source that ignores the
  abort and never yields keeps its slot (see the bounds). An iterable that ends means the source
  ended, one that throws means it failed (counted as `sourceErrors`; what it threw is never
  shown); a throw after the abort is the source obeying it and is not counted.
- **Untrusted.** What a port delivers is untrusted: a chunk that is not bytes and an entry that is
  not an entry are skipped.

## What the runtime keeps

`runtime.live()` answers for the sources of the views a UI draws. A request is the source, the
view's `owner` and `tail` (how many lines to keep; 200 when absent, at most the protocol's cap).
Requests that agree share one reading of the node.

| Part                | What it does                                                                                                                                                                                                                                                                |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `subscribe`         | Starts following the source and calls the listener when it changes, at most once for each turn of the event loop however many chunks came (and when the source ends or fails); the unsubscribe of the last listener aborts the source and drops its lines. It never throws. |
| `snapshot`          | `{ status, lines, version }`: the same object until the source changes, so it is a store snapshot. `idle` while nobody follows, `live`, `ended` and `failed` (the lines are kept) and `unavailable` (no port, too many sources, entries the view does not own).             |
| `isLive`, `hasLive` | Whether that source, or any, is being read: what a UI that commits its output holds back for.                                                                                                                                                                               |

The decoder reads UTF-8 across chunk boundaries (a character split between two chunks decodes
once; invalid bytes become U+FFFD), splits on `\n` and keeps the newest `tail` lines. **The lines
are raw text**: an escape sequence stays in the line until a UI draws it through the protocol's
`sgrToRuns`, the one rule for what survives (SGR only; every other escape and control character is
removed). A UI never draws a line by any other route.

## Drawing a bound log

`renderTree` takes an optional `live` reader (`LiveReader`: `snapshot({ source, tail? })`) and hands
it to every renderer as `context.live`; `liveReaderOf({ live, owner })` makes one for a view's
owner. A renderer only reads: following a source is the app's, so a drawing never starts a node's
output. A bound `log` is drawn from the snapshot while the source is `live`, `ended` or `failed`
and has lines (a failed one shows what it had); with no reader, no lines yet, or an `idle` or
`unavailable` source it is drawn as before (the text UI's `(live log: <node>)`).

**Every line goes through `sgrToRuns`** in the log's `ansi` mode (`strip` when absent) before it is
drawn, so a hostile line shows only its text and, in `sgr` mode, its tones. The text UI does this by
replacing each bound log with an inline log of those runs and letting the protocol's `viewText`
draw it (`withLiveLogs`), wherever the log is in the view: it draws no tones, and a failed source
adds the line `(source failed)`. `viewTextOf` reads the lines of the runtime it draws, or of the
`live` sources it is given when an app follows them in a runtime of their own (one that is not
replaced when the draw runtime is). A binding that draws per component (React, Ink) reads
`context.live` the same way and draws the runs.

## Bounds

Output is untrusted and may never stop, so everything is bounded.

| Bound                   | Value                 | When it is reached                                                            |
| ----------------------- | --------------------- | ----------------------------------------------------------------------------- |
| `DEFAULT_LIVE_TAIL`     | 200 lines             | The lines kept when the view gives no `tail` (never more than the protocol's) |
| `MAX_LIVE_BUFFER_CHARS` | 524,288 characters    | The oldest lines are dropped, whatever `tail` is                              |
| `MAX_LIVE_LINE_CHARS`   | 16,384 characters     | The rest of the line, up to its newline, is dropped                           |
| `MAX_LIVE_CHUNK_BYTES`  | 1,048,576 bytes       | A larger chunk keeps its last bytes                                           |
| `MAX_LIVE_SOURCES`      | 16 iterations at once | A source asked for past it is `unavailable` until a slot frees                |
| `CHUNKS_PER_TURN`       | 256 chunks            | The runtime yields to the event loop (a timer turn) before reading more       |

**The cap counts opened iterations until they settle**, not until somebody unsubscribes: a source
that ignores the abort and never yields keeps its slot, so following and leaving a hung node over
and over opens at most `MAX_LIVE_SOURCES` iterations (the slot is the price of a source that does
not stop, and only a source that settles frees it). A source asked for while every slot is taken
is `unavailable`, and opens by itself, in the order the sources asked, when a slot frees and its
listeners are still there: it does not have to be asked for again.

**What a request costs.** The key of a following is the source, the owner of the view and its
`tail`, so one view that varies its `tail` follows the same node once for each value, and two
extensions' views of one node follow it once each. Each is a slot of the cap, which is what bounds
the work; nothing else limits how a view chooses its `tail`.

## A new kind of source

`SourceRef` is a union in the protocol (`sourceRefSchema`), and a kind added to it needs a handler
(`openSource` in `live-handlers.helper.ts` for what a `log` binds; `openFrames` for the `frames` kind
of a `media` component, which holds a frame and not lines: [media](media.md)) and a live conformance
fixture that names `source/<kind>`
in its `covers` and gives a source of that kind. A test reads the kinds from the schema's union and
fails a kind that has either missing (`source-kinds.test.ts`, shown failing by a fake kind, a
removed handler and a removed fixture). It checks presence, not correctness: that the handler is
right and the fixture proves it is for the suites and for review.

## Who may follow what

An extension's view may follow the entries of its own entry types only (`<extension>.<name>`): a
`types` list naming another extension's type is refused (`unavailable`), and an entry of a type
the view does not own is skipped, so a port that streams a node's other entries shows none of them.
A view of the harness follows no entries. The host's check at write time (`source_not_owned`) stays
the authority over which node a view may bind to; this is the second line for what the port
delivers. An entry type has to be the extension's namespace and a name after the dot (`notes.` is
nobody's); beyond that the namespace rule is the host's, repeated and not stricter. **A
`node-output` source is not owner-filtered here:** a view may follow any node's output, as the host
already serves it to every reader of the conversation. Entries are drawn as plain lines: their
declared tone is not on the wire entry.
