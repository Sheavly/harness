import { describe, expect, it } from 'vitest';
import { decision } from '../../testing/approvals.fake.js';
import { sessionWorld } from '../../testing/session-world.fake.js';

/** A session that has the allowed site open, and the page it is on. */
async function onAllowedSite() {
  const world = sessionWorld({ allowed: ['https://example.com'] });

  await world.visit('https://example.com/');

  return { world, page: world.driver.browsers[0]!.page };
}

describe('what decides the requests of the browser', () => {
  it('asks the user, for the tool call that navigates, about a new origin', async () => {
    const world = sessionWorld({ answer: () => decision('approve') });

    await world.visit('https://example.com/');

    expect(world.gate.requests).toHaveLength(1);
    expect(world.gate.requests[0]).toMatchObject({
      command: 'browser_open: visit https://example.com',
    });
  });

  // One call consults the gate more than once (the address before it goes, the request as it
  // leaves, each redirect), so a yes for once has to cover all of that call and nothing after it.
  it('asks once for a call approved once, however often that call reaches the gate', async () => {
    const world = sessionWorld({ answer: () => decision('approve') });
    const twice = () =>
      world.sessions.act({
        context: world.context(),
        run: async (page) => {
          const { signal } = world.context();

          await page.goto({ url: 'https://example.com/', signal });
          await page.goto({ url: 'https://example.com/next', signal });
        },
      });

    await twice();

    expect(world.gate.requests).toHaveLength(1);

    await twice();

    expect(world.gate.requests).toHaveLength(2);
  });

  it('asks again in the same call when the first question got no answer', async () => {
    let asked = 0;
    const world = sessionWorld({
      answer: () => {
        asked += 1;

        if (asked === 1) {
          throw new Error('the approvals service failed');
        }

        return decision('approve');
      },
    });

    await world.sessions.act({
      context: world.context(),
      run: async (page) => {
        const { signal } = world.context();

        await expect(page.goto({ url: 'https://example.com/', signal })).rejects.toMatchObject({
          code: 'blocked',
        });
        // Not an answer: nothing is remembered, so the same origin is asked about again.
        await page.goto({ url: 'https://example.com/again', signal });
      },
    });

    expect(world.gate.requests).toHaveLength(2);
  });

  it('asks again for a different origin in a call that was approved once for another', async () => {
    const world = sessionWorld({ answer: () => decision('approve') });

    await world.sessions.act({
      context: world.context(),
      run: async (page) => {
        const { signal } = world.context();

        await page.goto({ url: 'https://one.example/', signal });
        await page.goto({ url: 'https://one.example/more', signal });
        await page.goto({ url: 'https://two.example/', signal });
      },
    });

    expect(world.gate.requests.map((request) => request.command)).toEqual([
      'browser_open: visit https://one.example',
      'browser_open: visit https://two.example',
    ]);
  });

  it('keeps an origin the user said no to refused in a later call, without asking again', async () => {
    const world = sessionWorld({ answer: () => decision('skip') });

    await expect(world.visit('https://example.com/')).rejects.toMatchObject({ code: 'blocked' });
    await expect(world.visit('https://example.com/later')).rejects.toMatchObject({
      code: 'blocked',
    });

    expect(world.gate.requests).toHaveLength(1);
  });

  it('leaves the running call its answers when a call that waited for its turn gives up', async () => {
    const world = sessionWorld({ answer: () => decision('approve') });
    let begin!: () => void;
    let proceed!: () => void;
    const started = new Promise<void>((resolve) => {
      begin = resolve;
    });
    const hold = new Promise<void>((resolve) => {
      proceed = resolve;
    });
    const running = world.sessions.act({
      context: world.context(),
      run: async (page) => {
        begin();
        await hold;
        // Still the running call: this navigation must be asked about, as a call's own.
        await page.goto({ url: 'https://example.com/', signal: world.context().signal });
      },
    });

    await started;

    const gaveUp = new AbortController();
    const waiting = world.sessions.act({
      context: world.context(gaveUp.signal),
      run: async () => undefined,
    });

    gaveUp.abort();
    await expect(waiting).rejects.toBeInstanceOf(Error);
    proceed();
    await running;

    expect(world.gate.requests).toHaveLength(1);
  });

  it('refuses a navigation to an address the policy blocks, and asks nobody', async () => {
    const world = sessionWorld();

    await expect(world.visit('http://169.254.169.254/latest/meta-data/')).rejects.toMatchObject({
      code: 'blocked',
    });
    expect(world.gate.requests).toEqual([]);
    expect(world.driver.browsers[0]?.page.visited).toEqual([]);
  });

  it('refuses a navigation the user said no to', async () => {
    const world = sessionWorld({ answer: () => decision('skip') });

    await expect(world.visit('https://example.com/')).rejects.toMatchObject({ code: 'blocked' });
  });

  it('lets a script, an image or a fetch reach a public address without asking', async () => {
    const { world, page } = await onAllowedSite();

    expect(await page.request({ url: 'https://cdn.example.net/app.js' })).toBe(true);
    expect(world.gate.requests).toEqual([]);
  });

  it.each([
    'http://127.0.0.1:8080/',
    'http://169.254.169.254/latest/meta-data/',
    'http://192.168.0.1/',
    'http://localhost/',
    'file:///etc/passwd',
    'http://[::1]/',
  ])('refuses a script, an image or a fetch to %s', async (url) => {
    const { page } = await onAllowedSite();

    expect(await page.request({ url })).toBe(false);
  });

  it('refuses a navigation the page starts on its own to an origin nobody allowed, without asking', async () => {
    const { world, page } = await onAllowedSite();

    expect(await page.request({ url: 'https://other.example/', kind: 'navigation' })).toBe(false);
    expect(await page.request({ url: 'https://example.com/next', kind: 'navigation' })).toBe(true);
    expect(world.gate.requests).toEqual([]);
  });

  it('keeps a navigation to an origin the user allowed for the session working outside a call', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');

    expect(
      await world.driver.browsers[0]!.page.request({
        url: 'https://example.com/later',
        kind: 'navigation',
      }),
    ).toBe(true);
  });
});
