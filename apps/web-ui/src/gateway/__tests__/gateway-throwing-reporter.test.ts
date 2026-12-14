import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { randomBytesFailingOnSecondCall } from '../../testing/failing-random.fake.js';
import { useGatewayFixtures } from '../../testing/use-gateway-fixture.fake.js';

// The callback `onUnexpectedError` is the caller's, and a careless one throws. That must not end
// the process (an unhandled rejection or an uncaught exception does), and must not cost the
// request its fixed 500.
const start = useGatewayFixtures();
const escaped: unknown[] = [];
const noteEscape = (reason: unknown) => escaped.push(reason);

beforeEach(() => {
  escaped.length = 0;
  process.on('unhandledRejection', noteEscape);
  process.on('uncaughtException', noteEscape);
});

afterEach(() => {
  process.off('unhandledRejection', noteEscape);
  process.off('uncaughtException', noteEscape);
});

const reporterThatThrows = () => {
  throw new Error('the reporter failed');
};

describe('a callback for unexpected errors that throws', () => {
  it('does not cost a failed code exchange its fixed 500, or the process an unhandled rejection', async () => {
    const fixture = await start({
      onUnexpectedError: reporterThatThrows,
      randomBytes: randomBytesFailingOnSecondCall(),
    });
    const { answer } = await fixture.login();

    expect(answer.status).toBe(500);
    expect(answer.body).toBe('{"error":{"code":"internal"}}');
    // The fixture kept the error before its callback threw, so the report did happen.
    expect(fixture.unexpected).toHaveLength(1);

    // Let any rejection that was going to surface do so.
    await new Promise((resolve) => setImmediate(resolve));
    expect(escaped).toEqual([]);
  });

  it('does not cost requests that fail in the pipeline their fixed 500, and leaves the gateway serving', async () => {
    const fixture = await start({ onUnexpectedError: reporterThatThrows });
    const call = {
      method: 'GET',
      target: '/api/conversations',
      cookie: (await fixture.login()).cookie,
    };
    const answers = [
      await fixture.sendWithFailingClock(call),
      await fixture.sendWithFailingClock(call),
      await fixture.send(call),
    ];

    expect(answers.map((answer) => answer.status)).toEqual([500, 500, 200]);
    expect(answers[0]?.body).toBe('{"error":{"code":"internal"}}');
    // Let any exception that was going to surface do so.
    await new Promise((resolve) => setImmediate(resolve));
    expect(escaped).toEqual([]);
  });
});
