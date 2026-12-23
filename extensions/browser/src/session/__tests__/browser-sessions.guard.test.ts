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

  it('refuses a navigation to an address the policy blocks, and asks nobody', async () => {
    const world = sessionWorld();

    await expect(world.visit('http://127.0.0.1:8080/admin')).rejects.toMatchObject({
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
