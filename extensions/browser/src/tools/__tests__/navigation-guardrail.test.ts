import { describe, expect, it } from 'vitest';
import { decision } from '../../testing/approvals.fake.js';
import { toolWorld } from '../../testing/tool-world.fake.js';

/** This machine and the local network: the agent may open them (after a question), a public page never. */
const LOCAL = [
  'http://127.0.0.1:8080/',
  'http://localhost/',
  'http://[::1]/',
  'http://10.0.0.5/',
  'http://192.168.1.1/',
  'http://2130706433/',
  'http://0x7f.1/',
  'http://[::ffff:127.0.0.1]/',
  'http://printer.local/',
];

/** Never reached by anyone: metadata, shared, unspecified, reserved, and what is not a web address. */
const NEVER = [
  'http://169.254.169.254/latest/meta-data/',
  'http://[fd00:ec2::254]/',
  'http://100.100.100.200/',
  'http://0.0.0.0/',
  'http://[fe80::1]/',
  'file:///etc/passwd',
  'data:text/html,hi',
  'javascript:alert(1)',
  'blob:https://example.com/1',
  'ftp://example.com/',
  'https://user:pw@example.com/',
];
const BLOCKED = [...LOCAL, ...NEVER];

describe('every way a tool or a page reaches an address keeps behind the policy (fake driver)', () => {
  it.each(LOCAL)(
    'browser_open asks about %s like any website, and visits it only when the user says yes',
    async (url) => {
      const world = toolWorld({ answer: () => decision('allow_session') });

      expect((await world.call('browser_open', { url })).isError).toBe(false);
      expect(world.gate.requests).toHaveLength(1);
    },
  );

  it.each(NEVER)(
    'browser_open and browser_navigate refuse %s, ask nobody and visit nothing',
    async (url) => {
      const world = toolWorld();

      await world.call('browser_open', { url: 'https://example.com/' });

      const opened = await world.call('browser_open', { url });
      const navigated = await world.call('browser_navigate', { url });

      expect([opened.isError, navigated.isError]).toEqual([true, true]);
      expect(world.page().visited).toEqual(['https://example.com/']);
      expect(world.gate.requests).toHaveLength(1);
    },
  );

  it.each(BLOCKED)(
    'a page cannot reach %s as a navigation, a script, an image or a fetch',
    async (url) => {
      const world = toolWorld({ allowed: ['https://example.com'] });

      await world.call('browser_open', { url: 'https://example.com/' });

      const { page } = world;
      const results = await Promise.all([
        page().request({ url, kind: 'navigation' }),
        page().request({ url, kind: 'subresource' }),
      ]);

      expect(results).toEqual([false, false]);
      expect(page().requested).toEqual([]);
    },
  );

  it('refuses a block-listed origin even when the user was never asked and the allow list names it', async () => {
    const world = toolWorld({
      allowed: ['https://evil.example'],
      blocked: ['https://evil.example'],
    });
    const result = await world.call('browser_open', { url: 'https://evil.example/' });

    expect(result.isError).toBe(true);
    expect(world.gate.requests).toEqual([]);
  });

  it('never lets the allow list open an address the policy blocks', async () => {
    const world = toolWorld({
      allowed: ['http://169.254.169.254', 'http://[fd00:ec2::254]', 'http://100.100.100.200'],
    });

    for (const url of [
      'http://169.254.169.254/',
      'http://[fd00:ec2::254]/',
      'http://100.100.100.200/',
    ]) {
      expect((await world.call('browser_open', { url })).isError).toBe(true);
    }

    expect(world.driver.browsers).toHaveLength(0);
  });

  it('lets the allow list open a local address without asking, and the block list still wins', async () => {
    const world = toolWorld({
      allowed: ['http://localhost:3000', 'http://192.168.1.20'],
      blocked: ['http://192.168.1.20'],
      answer: () => decision('skip'),
    });

    expect((await world.call('browser_open', { url: 'http://localhost:3000/' })).isError).toBe(
      false,
    );
    expect((await world.call('browser_open', { url: 'http://192.168.1.20/' })).isError).toBe(true);
    expect(world.gate.requests).toEqual([]);
  });

  it('asks about a new origin for a navigation of a tool call, once, and not for what a page loads', async () => {
    const world = toolWorld({ answer: () => decision('approve') });

    await world.call('browser_open', { url: 'https://example.com/' });
    await world.page().request({ url: 'https://cdn.example.net/a.js', kind: 'subresource' });

    expect(world.gate.requests).toHaveLength(1);
  });

  it('refuses a navigation the page starts on its own to an origin nobody allowed', async () => {
    const world = toolWorld({ answer: () => decision('approve') });

    await world.call('browser_open', { url: 'https://example.com/' });

    expect(await world.page().request({ url: 'https://other.example/', kind: 'navigation' })).toBe(
      false,
    );
    expect(world.gate.requests).toHaveLength(1);
  });
});
