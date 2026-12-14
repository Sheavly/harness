import type { GatewayLimits } from '../gateway/gateway.types.js';
import { startGateway } from '../gateway/start-gateway.helper.js';
import { BACKEND_TOKEN } from './backend-token.constants.js';
import { openRaw } from './open-raw.fake.js';
import { makePageFolder } from './page-folder.fake.js';
import { sendRaw } from './raw-request.fake.js';
import { startRecordingBackend } from './recording-backend.fake.js';

type SentAnswer = Awaited<ReturnType<typeof sendRaw>>;

type HeaderChoices = {
  host?: string | string[];
  origin?: string | null;
  site?: string | null;
  cookie?: string | undefined;
  extra?: string[];
};

/**
 * The whole gateway on a free port in front of a recording backend, a built page in a temporary
 * folder, and a browser to drive it: requests carry what a real browser sends, a session is made
 * the way the launcher makes it (the code of `issueLaunchUrl`, posted to `/session`), and every
 * answer `send` gets is kept in `transcript`, for a test that scans a whole session. `clock` is
 * the session clock: a test moves `clock.now` to age sessions. Tests only.
 */
export async function startGatewayFixture(
  params: {
    limits?: GatewayLimits;
    sweepEveryMs?: number;
    randomBytes?: (size: number) => Buffer;
    /** Called after the fixture has kept the error in `unexpected`; a test makes it throw. */
    onUnexpectedError?: (error: unknown) => void;
    /** The backend's token, and the gateway's; the long distinctive one by default. */
    token?: string;
    /** The token the gateway holds; the backend's own by default, so a test can make it stale. */
    gatewayToken?: string;
    /** A dev server for the gateway to proxy the page to, instead of the built page. */
    devServer?: string;
  } = {},
) {
  const token = params.token ?? BACKEND_TOKEN;
  const page = await makePageFolder({
    files: {
      'index.html':
        '<!doctype html><title>Sheavly</title><script type="module" src="/assets/app.js"></script>',
      'assets/app.js': 'console.log("page")',
      'assets/app.css': 'body{}',
    },
  });
  const backend = await startRecordingBackend({ token });
  const unexpected: unknown[] = [];
  // `fail` makes the clock throw, to put a failure into the middle of handling a request.
  const clock = { now: 1_000_000, fail: false };
  const gateway = await startGateway({
    backendUrl: `http://127.0.0.1:${backend.port}`,
    token: params.gatewayToken ?? token,
    ...(params.devServer === undefined
      ? { clientDir: page.clientDir }
      : { devServer: params.devServer }),
    onUnexpectedError: (error) => {
      unexpected.push(error);
      params.onUnexpectedError?.(error);
    },
    now: () => {
      if (clock.fail) throw new RangeError('the clock failed');

      return clock.now;
    },
    ...(params.limits !== undefined && { limits: params.limits }),
    ...(params.sweepEveryMs !== undefined && { sweepEveryMs: params.sweepEveryMs }),
    ...(params.randomBytes !== undefined && { randomBytes: params.randomBytes }),
  });
  const port = Number(new URL(gateway.origin).port);
  const transcript: SentAnswer[] = [];
  /**
   * The headers of a request from the page itself. Each of `host`, `origin` and `site` can be
   * replaced (a list of hosts sends the header once for each) or left out with `null`, to send the
   * request a hostile page would.
   */
  const headers = (call: HeaderChoices = {}) => {
    const { host = `127.0.0.1:${port}`, origin = gateway.origin, site = 'same-origin' } = call;
    const hosts = Array.isArray(host) ? host : [host];

    return [
      ...hosts.flatMap((value) => ['Host', value]),
      ...(origin === null ? [] : ['Origin', origin]),
      ...(site === null ? [] : ['Sec-Fetch-Site', site]),
      ...(call.cookie === undefined ? [] : ['Cookie', call.cookie]),
      ...(call.extra ?? []),
    ];
  };
  const send = async (
    call: HeaderChoices & { method: string; target: string; body?: string | undefined },
  ) => {
    const answer = await sendRaw({
      port,
      method: call.method,
      target: call.target,
      headers: headers(call),
      body: call.body,
    });

    transcript.push(answer);

    return answer;
  };

  /** Sends a request while the session clock throws, to fail in the middle of the pipeline. */
  const sendWithFailingClock = async (call: Parameters<typeof send>[0]) => {
    clock.fail = true;

    try {
      return await send(call);
    } finally {
      clock.fail = false;
    }
  };

  /** Makes a session the way the launcher does, and returns its cookie as `name=value`. */
  const login = async () => {
    const code = new URL(gateway.issueLaunchUrl()).hash.slice('#code='.length);
    const body = JSON.stringify({ code });
    const answer = await send({
      method: 'POST',
      target: '/session',
      extra: [
        'Content-Type',
        'application/json',
        'Content-Length',
        String(Buffer.byteLength(body)),
      ],
      body,
    });

    return { answer, cookie: String(answer.headers['set-cookie']).split(';')[0] ?? '' };
  };

  return {
    backend,
    gateway,
    port,
    clock,
    unexpected,
    transcript,
    page,
    headers,
    send,
    sendWithFailingClock,
    login,
    open: (call: HeaderChoices & { method: string; target: string }) =>
      openRaw({ port, method: call.method, target: call.target, headers: headers(call) }),
    /**
     * Opens an event stream the backend keeps open, with the session of `cookie`, and says when
     * the browser's side of it has closed.
     */
    subscribe: async (cookie: string) => {
      backend.handle(({ response }) => {
        response.writeHead(200, { 'content-type': 'text/event-stream' });
        response.write('data: 1\n\n');
      });

      const call = openRaw({
        port,
        method: 'QUERY',
        target: '/api/conversations/c1/subscribe',
        headers: headers({
          cookie,
          extra: ['Content-Type', 'application/json', 'Content-Length', '2'],
        }),
      });

      call.request.end('{}');

      const response = await call.response;
      let closed = false;

      response.on('close', () => {
        closed = true;
      });
      response.on('error', () => undefined);
      response.resume();

      return { response, isClosed: () => closed };
    },
    close: async () => {
      await gateway.close();
      await backend.close();
      await page.remove();
    },
  };
}
