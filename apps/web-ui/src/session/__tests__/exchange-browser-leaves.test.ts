import { randomBytes } from 'node:crypto';
import { until } from '@sheavly/testing/wait/until.fake';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openRaw } from '../../testing/open-raw.fake.js';
import { startGuardedServer } from '../../testing/guarded-server.fake.js';
import { handleLogin } from '../exchange.routes.js';
import { SessionStore } from '../session.service.js';

// A browser that leaves in the middle of its code exchange is an ordinary event, not a failure:
// the exchange ends without a result and without an error. What is observed is the promise of the
// exchange itself, so there is nothing to wait out and nothing to prove by silence.
let port: number;
let close: () => Promise<void>;
let handled: Promise<void> | undefined;

beforeEach(async () => {
  handled = undefined;
  ({ port, close } = await startGuardedServer({
    onAllowed: ({ request, response }) => {
      handled = handleLogin({
        request,
        response,
        store: new SessionStore({ now: () => 0, randomBytes }),
      });
    },
  }));
});

afterEach(async () => {
  await close();
});

function startExchange() {
  return openRaw({
    port,
    method: 'POST',
    target: '/session',
    headers: [
      'Host',
      `127.0.0.1:${String(port)}`,
      'Origin',
      `http://127.0.0.1:${String(port)}`,
      'Sec-Fetch-Site',
      'same-origin',
      'Content-Type',
      'application/json',
      'Content-Length',
      '60',
    ],
  });
}

describe('a browser that leaves in the middle of its code exchange', () => {
  it('ends the exchange with no result and no error', async () => {
    const call = startExchange();

    call.request.on('error', () => undefined);
    call.request.write('{"code":"');
    await until(() => handled !== undefined);

    call.request.destroy();

    await expect(handled).resolves.toBeUndefined();
  });

  it('ends it the same way when the browser leaves before sending a byte of the body', async () => {
    const call = startExchange();

    call.request.on('error', () => undefined);
    call.request.flushHeaders();
    await until(() => handled !== undefined);

    call.request.destroy();

    await expect(handled).resolves.toBeUndefined();
  });
});
