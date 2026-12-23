import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { inspect } from 'node:util';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { followFrames } from '@sheavly/client/live/follow-frames.helper';
import { imageBytes, liveRefusalOf } from '@sheavly/extension/testing/live-world.fake';
import { LIVE_MEDIA_TYPES, MAX_LIVE_FRAME_BYTES } from '@sheavly/protocol/live/live.constants';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { cameraExtension } from '../../testing/camera-extension.fake.js';
import { useServedExtensions } from '../../testing/served-extensions.fake.js';
import { TEST_TOKEN } from '../../testing/testing.constants.js';

// THE CLOSING GUARDRAIL of the live frames: they are presentation, not record. A conversation that
// streamed many frames of several streams, one at the 2 MiB cap among them, and had a subscriber
// attached, holds none of their bytes anywhere: not in a file under its folder, and not in what any
// route that serves stored or replayed data answers. The media types a frame may carry are exactly
// the protocol's allow-list. A scratch change that stored a frame, or let a type in, fails these.
//
// WHAT IT SCANS: every file under the whole temporary tree the test made (the kept conversations,
// the workspace and the home, dotfiles and any size, recursively), every answer of the routes that
// serve stored or replayed data, what the process wrote to `process.stdout`, `process.stderr` and
// the `console`, the entries the backend logged, and what a failing sink makes the host report.
// WHAT IT CANNOT SEE: frame bytes kept in memory (the hub's `heldBytes` bound is its own test), a
// file outside the temporary tree (the real home, or a file written straight into
// `os.tmpdir()` beside the test's own folder, which this does not scan), the network (a sink that
// sends the bytes to another host), a leak that encodes the bytes beyond the marker and the size
// check (a hash, say), and a log written by a child process.

const served = useServedExtensions();
const MAIN = 'camera.main';
const SIDE = 'camera.side';
const CONTROL = 'FRAME-MARKER-CONTROL';

afterEach(() => {
  vi.restoreAllMocks();
});

/**
 * Starts writing down everything the process prints (`process.stdout`, `process.stderr` and the
 * console, which a test runner reroutes) and returns what was written so far. The text is still
 * passed on, so a failing test shows it.
 */
function capturedOutput(): () => string {
  const written: string[] = [];
  const note = (chunk: unknown) => {
    written.push(
      typeof chunk === 'string' ? chunk : Buffer.from(chunk as Uint8Array).toString('latin1'),
    );
  };

  for (const stream of [process.stdout, process.stderr]) {
    const original = stream.write.bind(stream);

    vi.spyOn(stream, 'write').mockImplementation((chunk: unknown, ...rest: unknown[]) => {
      note(chunk);

      return (original as (...args: unknown[]) => boolean)(chunk, ...rest);
    });
  }

  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    const original = console[method].bind(console);

    vi.spyOn(console, method).mockImplementation((...args: unknown[]) => {
      note(args.map((arg) => (typeof arg === 'string' ? arg : inspect(arg))).join(' '));
      original(...args);
    });
  }

  return () => written.join('');
}

/** A PNG-headed frame whose every byte after the head is `marker` repeated, so any piece of it holds the marker. */
function markedFrame(params: { marker: string; size: number }): Uint8Array {
  const bytes = imageBytes({ mediaType: 'image/png', size: params.size });
  const text = Buffer.from(params.marker);

  for (let at = 8; at < bytes.byteLength; at += 1) bytes[at] = text[(at - 8) % text.length] ?? 0;

  return bytes;
}

/** Every file under `folder`, with its size, however deep. */
async function filesUnder(folder: string): Promise<{ file: string; bytes: Buffer }[]> {
  const found: { file: string; bytes: Buffer }[] = [];

  for (const entry of await readdir(folder, { withFileTypes: true })) {
    const full = path.join(entry.parentPath, entry.name);

    if (entry.isDirectory()) found.push(...(await filesUnder(full)));
    else if ((await stat(full)).isFile()) found.push({ file: full, bytes: await readFile(full) });
  }

  return found;
}

/** What `routes` answer, read to their end or, for a stream, until it says the replay is over. */
async function answersOf(params: {
  world: Awaited<ReturnType<typeof served.serve>>;
  routes: { method: string; path: string; body?: object }[];
}): Promise<string> {
  const texts: string[] = [];

  for (const { method, path: route, body } of params.routes) {
    const response = await params.world.api.app.request(
      `/conversations/${params.world.id}${route}`,
      {
        method,
        headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
        ...(body && { body: JSON.stringify(body) }),
      },
    );

    texts.push(await readUntilReplayed(response));
  }

  return texts.join('\n');
}

/** A response's text; of an event stream, what it says until both channels have said their replay is over. */
async function readUntilReplayed(response: Response): Promise<string> {
  const reader: ReadableStreamDefaultReader<Uint8Array> | undefined = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';

  while (reader) {
    const chunk = await reader.read();

    if (chunk.done) break;

    text += decoder.decode(chunk.value, { stream: true });

    if (text.split('"type":"replayed"').length > 2) break;
  }

  await reader?.cancel();

  return text;
}

/**
 * The camera extension served over real files, with everything it could print or report
 * captured: the process's output (`printed`) and what the app's problem reporter was told
 * (`problems`, the reporter path: text a person reads).
 */
async function servedCamera() {
  const printed = capturedOutput();
  const problems: unknown[] = [];
  const camera = cameraExtension();
  const world = await served.serve({
    extensions: [camera.extension],
    files: true,
    onProblem: (error) => problems.push(error),
  });

  return { printed, problems, camera, world };
}

describe('a conversation that streamed live frames', () => {
  it('holds none of their bytes in any file, and none of any route that serves what is stored or replayed', async () => {
    const { printed, problems, camera, world } = await servedCamera();
    const id = conversationIdSchema.parse(world.id);
    const subscriber = await followFrames({ client: world.client, id, streams: [MAIN, SIDE] });

    // A view that holds text, so the scan below is shown able to find a marker where one is stored.
    camera.ui().put({
      key: 'board',
      kind: 'camera.board',
      surface: 'transcript',
      view: { type: 'text', content: CONTROL },
    });

    const main = camera.live().frames(MAIN);
    const side = camera.live().frames(SIDE);

    for (let frame = 0; frame < 20; frame += 1) {
      main.push({
        bytes: markedFrame({ marker: `FRAME-MARKER-MAIN-${frame}-`, size: 32 * 1024 }),
        mediaType: 'image/png',
        width: 8,
        height: 8,
      });
    }

    for (let frame = 0; frame < 10; frame += 1) {
      side.push({
        bytes: markedFrame({ marker: `FRAME-MARKER-SIDE-${frame}-`, size: 16 * 1024 }),
        mediaType: 'image/png',
        width: 8,
        height: 8,
      });
    }

    side.push({
      bytes: markedFrame({ marker: 'FRAME-MARKER-CAP-', size: MAX_LIVE_FRAME_BYTES }),
      mediaType: 'image/png',
      width: 8,
      height: 8,
    });

    // The subscriber is attached and reads: the frames are delivered, which is all they are for.
    expect((await subscriber.next()).done).toBe(false);
    await subscriber.return(undefined);

    const answered = await answersOf({
      world,
      routes: [
        { method: 'GET', path: '/messages' },
        { method: 'GET', path: '/tree' },
        { method: 'GET', path: '/usage' },
        {
          method: 'QUERY',
          path: '/subscribe',
          body: {
            subscriptions: [
              { channel: 'tree', from: 'start' },
              { channel: 'views', from: 'start' },
            ],
          },
        },
      ],
    });
    const listed = await world.client.call('queryStoredConversations', { body: {} });

    await world.client.send('closeConversation', { id });

    // The WHOLE temporary tree of the test, not only the kept conversations: a leak into the
    // workspace folder or the home is as much a leak.
    const files = await filesUnder(world.tree);
    const framed = /FRAME-MARKER-(MAIN|SIDE|CAP)/;
    const stored = files.reduce((total, { bytes }) => total + bytes.byteLength, 0);
    const logged = world.entries.map((entry) => inspect(entry, { depth: null })).join('\n');

    // The scan sees a marker where one is stored: the control, in the views channel, and only there.
    expect(files.filter(({ bytes }) => bytes.includes(CONTROL)).length).toBeGreaterThan(0);
    expect(answered).toContain(CONTROL);
    // No frame, of either stream or of the cap, is in any file, and no route says one.
    expect(
      files.filter(({ bytes }) => framed.test(bytes.toString('latin1'))).map(({ file }) => file),
    ).toEqual([]);
    expect(framed.test(answered)).toBe(false);
    expect(framed.test(JSON.stringify(listed))).toBe(false);
    // Nor on the process's output, nor in what the backend logged, nor in a problem it reported.
    expect(framed.test(printed())).toBe(false);
    expect(framed.test(logged)).toBe(false);
    expect(framed.test(problems.map((error) => inspect(error, { depth: null })).join('\n'))).toBe(
      false,
    );
    // Nor in any other form (base64, say): the whole tree is a small fraction of what streamed.
    expect(files.length).toBeGreaterThan(0);
    expect(stored).toBeLessThan(MAX_LIVE_FRAME_BYTES / 4);
  });

  it('reports a sink that fails with a frame in hand without a byte of the frame in the problem or the log', async () => {
    const { printed, problems, camera, world } = await servedCamera();
    const { sink } = world.conversations.get(conversationIdSchema.parse(world.id)).harness.live;

    // The app's sink fails on every frame, with the frame it was handed.
    sink.frame = (frame) => {
      throw new Error(`the sink failed on ${frame.stream} #${String(frame.seq)}`);
    };

    camera
      .live()
      .frames(MAIN)
      .push({
        bytes: markedFrame({ marker: 'FRAME-MARKER-MAIN-FAIL-', size: 4096 }),
        mediaType: 'image/png',
        width: 8,
        height: 8,
      });

    const reported = problems.map((error) => inspect(error, { depth: null })).join('\n');
    const logged = world.entries.map((entry) => inspect(entry, { depth: null })).join('\n');

    expect(problems).toHaveLength(1);
    expect(reported).toContain('the sink failed on camera.main #0');
    expect(reported.includes('FRAME-MARKER-MAIN')).toBe(false);
    expect(logged.includes('FRAME-MARKER-MAIN')).toBe(false);
    expect(printed().includes('FRAME-MARKER-MAIN')).toBe(false);
  });

  it('has no channel, history or subscribe position that names the frames: asking to follow `live` or `frames` is refused', async () => {
    const camera = cameraExtension();
    const world = await served.serve({ extensions: [camera.extension], files: true });

    for (const channel of ['live', 'frames', 'camera.main']) {
      const response = await world.api.app.request(`/conversations/${world.id}/subscribe`, {
        method: 'QUERY',
        headers: { authorization: `Bearer ${TEST_TOKEN}`, 'content-type': 'application/json' },
        body: JSON.stringify({ subscriptions: [{ channel, from: 'start' }] }),
      });

      expect({ channel, ok: response.ok }).toEqual({ channel, ok: false });
      await response.body?.cancel();
    }
  });
});

describe('the media types of a live frame', () => {
  it('are exactly the protocol’s allow-list: JPEG, PNG and WebP', () => {
    expect([...LIVE_MEDIA_TYPES]).toEqual(['image/jpeg', 'image/png', 'image/webp']);
  });

  it.each(LIVE_MEDIA_TYPES)('accept %s with the bytes of that type', async (mediaType) => {
    const camera = cameraExtension();

    await served.serve({ extensions: [camera.extension] });

    expect(
      camera
        .live()
        .frames(MAIN)
        .push({ bytes: imageBytes({ mediaType }), mediaType, width: 2, height: 2 }),
    ).toBe('sent');
  });

  it.each([
    ['image/gif', imageBytes({ mediaType: 'image/png' }), 'media_type'],
    [
      'image/svg+xml',
      new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"/>'),
      'media_type',
    ],
    ['image/bmp', Uint8Array.of(0x42, 0x4d, 0, 0, 0, 0), 'media_type'],
    ['text/html', new TextEncoder().encode('<script>alert(1)</script>'), 'media_type'],
    ['', imageBytes({ mediaType: 'image/png' }), 'media_type'],
    ['IMAGE/PNG', imageBytes({ mediaType: 'image/png' }), 'media_type'],
    ['image/jpeg', imageBytes({ mediaType: 'image/png' }), 'media_mismatch'],
    ['image/png', imageBytes({ mediaType: 'image/jpeg' }), 'media_mismatch'],
    ['image/webp', imageBytes({ mediaType: 'image/png' }), 'media_mismatch'],
  ])('refuse %j with these bytes (%s)', async (mediaType, bytes, problem) => {
    const camera = cameraExtension();

    await served.serve({ extensions: [camera.extension] });

    const stream = camera.live().frames(MAIN);
    const refused = liveRefusalOf(() =>
      stream.push({ bytes, mediaType: mediaType as 'image/png', width: 2, height: 2 }),
    );

    expect(refused.problem).toBe(problem);
  });
});
