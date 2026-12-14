import type { IncomingHttpHeaders } from 'node:http';
import type { openRaw } from './open-raw.fake.js';
import type { startRecordingBackend } from './recording-backend.fake.js';

type RecordingBackend = Awaited<ReturnType<typeof startRecordingBackend>>;

/**
 * The scenario of a stream that is not buffered: the backend sends one event and holds the stream
 * open, the page reads that event, and only then is the backend let go to send a heartbeat and a
 * second event and end. Returns what the page got first (while the backend was still holding),
 * the headers of the answer, and what came after. Tests only.
 */
export async function holdAndReadStream(params: {
  backend: RecordingBackend;
  /** Opens the subscription as the page does and ends its small request body. */
  openSubscription: () => ReturnType<typeof openRaw>;
}): Promise<{ first: string; headers: IncomingHttpHeaders; rest: string }> {
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });

  params.backend.handle(({ response }) => {
    response.writeHead(200, { 'content-type': 'text/event-stream', 'x-accel-buffering': 'no' });
    response.write('data: {"n":1}\n\n');
    void held.then(() => {
      response.write(': heartbeat\n\n');
      response.write('data: {"n":2}\n\n');
      response.end();
    });
  });

  const response = await params.openSubscription().response;
  const chunks = response[Symbol.asyncIterator]();
  const first = ((await chunks.next()).value as Buffer).toString('utf8');

  release();

  let rest = '';

  for await (const chunk of { [Symbol.asyncIterator]: () => chunks }) {
    rest += (chunk as Buffer).toString('utf8');
  }

  return { first, headers: response.headers, rest };
}

/** Makes the backend answer an upload only once it has the whole body. Tests only. */
export function answerWhenUploadComplete(backend: RecordingBackend): void {
  backend.handle(({ request, response }) => {
    request.on('end', () => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end('{"stored":true}');
    });
    request.resume();
  });
}

/** Whether the backend has the first three bytes of an upload and no more. Tests only. */
export function threeBytesArrived(backend: RecordingBackend): boolean {
  const [seen] = backend.requests;

  return seen !== undefined && backend.bodyOf(seen).length === 3;
}
