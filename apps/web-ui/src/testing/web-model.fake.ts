import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { WebModel } from './web-model.types.js';

type ModelEvent = Record<string, unknown>;

const COMMAND = "echo 'line one'; sleep 1; echo 'line two'; sleep 1; echo 'line three'";

const LONG_REPLY = [
  '# A longer reply',
  '',
  'This reply is **long** on purpose, so the page has something to follow while it grows.',
  '',
  '- the first point, which says one thing',
  '- the second point, which says another',
  '- the third point, which is `code`',
  '',
  '| name | state |',
  '| --- | --- |',
  '| alpha | ok |',
  '| beta | failed |',
  '',
  '```ts',
  'export function greet(name: string): string {',
  '  return `hello ${name}`;',
  '}',
  '```',
  '',
  'And a closing line that ends it.',
].join('\n');

/** The pieces a reply is written in: a few characters at a time. */
function piecesOf(text: string): string[] {
  return text.match(/[\s\S]{1,7}/g) ?? [];
}

function textEvents(text: string): ModelEvent[] {
  return piecesOf(text).map((delta) => ({ type: 'response.output_text.delta', delta }));
}

const completed: ModelEvent = {
  type: 'response.completed',
  response: { usage: { input_tokens: 1200, output_tokens: 80 } },
};

/** What the model answers to what it was sent (`input`, as text). */
function answerTo(params: { sent: string; finished: boolean }): ModelEvent[] {
  const { sent, finished } = params;

  // The run the conversation starts itself when the background command ends.
  if (finished) {
    return [...textEvents('The command finished: all three lines were printed.'), completed];
  }

  if (sent.includes('function_call_output')) {
    return [
      ...textEvents('The command is running in the background: its output is in the card above.'),
      completed,
    ];
  }

  if (/\brun\b/.test(sent)) {
    return [
      {
        type: 'response.output_item.done',
        item: {
          type: 'function_call',
          call_id: 'call_run_1',
          name: 'run_command',
          arguments: JSON.stringify({
            command: COMMAND,
            description: 'Count to three',
            background: true,
          }),
        },
      },
      completed,
    ];
  }

  if (/\blong\b/.test(sent)) return [...textEvents(LONG_REPLY), completed];

  return [...textEvents('pong from the fake model'), completed];
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) chunks.push(Buffer.from(chunk as Uint8Array));

  return Buffer.concat(chunks).toString('utf8');
}

/**
 * The last thing a request sent that is the user's or the tool's, as text: a user line, or the
 * result of a call, whichever came last. What the harness adds around them (its notices and the
 * instruction context) is not the user's and is left out.
 */
function lastSent(body: string): string {
  const parsed = JSON.parse(body) as { input?: unknown };
  const input = Array.isArray(parsed.input) ? (parsed.input as unknown[]) : [];
  let last = '';

  for (const item of input) {
    const text = JSON.stringify(item);
    const addedByHarness =
      text.includes('<harness-notice') || text.includes('<instruction-context');

    if (
      text.includes('function_call_output') ||
      (text.includes('"role":"user"') && !addedByHarness)
    ) {
      last = text;
    }
  }

  return last;
}

/**
 * Test-only: a model endpoint on the OpenAI Responses route that answers the way a scripted model
 * would, so a real backend can be driven end to end with no key and no network. What it says
 * follows the last thing it was sent: a command's result is answered with a closing reply; a
 * prompt that names `run` asks to run a command (which the backend holds for approval); one that
 * names `long` is answered with a long markdown reply; any other is answered with a short one.
 * Text arrives in small pieces, `tokenDelayMs` apart, so a page can be seen filling.
 */
/** Starts the model on a free loopback port; `close` stops it. */
export async function startWebModel(params: { tokenDelayMs?: number } = {}): Promise<WebModel> {
  const { tokenDelayMs = 0 } = params;
  const seen: string[] = [];
  const server: Server = createServer((request, response) => {
    void (async () => {
      const body = await readBody(request);
      const sent = lastSent(body);
      const finished = body.includes('task-finished');

      seen.push(sent);
      response.writeHead(200, { 'content-type': 'text/event-stream' });

      for (const event of answerTo({ sent, finished })) {
        response.write(`data: ${JSON.stringify(event)}\n\n`);

        if (tokenDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, tokenDelayMs));
      }

      response.end();
    })();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  const { port } = server.address() as AddressInfo;

  return {
    baseUrl: `http://127.0.0.1:${String(port)}/v1`,
    requests: () => [...seen],
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
