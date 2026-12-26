import { describe, expect, it } from 'vitest';
import { decision } from '../../testing/approvals.fake.js';
import { sessionWorld } from '../../testing/session-world.fake.js';

const TOP = 'https://shop.example/cart';
const THIRD = 'https://tracker.example/p.gif';
const OWN = 'https://shop.example/logo.png';

describe('the browser session in strict mode', () => {
  it('refuses a script, image or fetch for another origin, and allows one for the page', async () => {
    const { sessions, gate } = sessionWorld({ blockThirdParty: true });

    expect(await sessions.guard({ url: THIRD, kind: 'subresource', top: TOP })).toEqual({
      allowed: false,
    });
    expect(await sessions.guard({ url: OWN, kind: 'subresource', top: TOP })).toEqual({
      allowed: true,
      url: OWN,
      scope: 'public',
    });
    expect(gate.requests).toEqual([]);
  });

  it('refuses the document of a frame for another origin without asking, which it would have asked about', async () => {
    const strict = sessionWorld({ blockThirdParty: true });
    const normal = sessionWorld({ answer: () => decision('skip') });

    const inStrict = await strict.visit('https://shop.example/cart').then(() =>
      strict.sessions.act({
        context: strict.context(),
        run: async () => strict.sessions.guard({ url: THIRD, kind: 'frame', top: TOP }),
      }),
    );
    const inNormal = await normal.sessions.act({
      context: normal.context(),
      run: async () => normal.sessions.guard({ url: THIRD, kind: 'frame', top: TOP }),
    });

    expect(inStrict).toEqual({ allowed: false });
    expect(strict.gate.requests).toHaveLength(1);
    // Without strict mode a frame of the page at a new origin is asked about, as before.
    expect(inNormal).toEqual({ allowed: false });
    expect(normal.gate.requests).toHaveLength(1);
  });

  it('allows a frame for the page itself and an allowed origin', async () => {
    const { sessions } = sessionWorld({
      blockThirdParty: true,
      allowed: ['https://widgets.example'],
    });

    expect((await sessions.guard({ url: OWN, kind: 'frame', top: TOP })).allowed).toBe(true);
    expect(
      (await sessions.guard({ url: 'https://widgets.example/w', kind: 'frame', top: TOP })).allowed,
    ).toBe(true);
  });

  it('still asks about the page itself: a navigation is what the user chose to visit', async () => {
    const { visit, gate } = sessionWorld({ blockThirdParty: true });

    await visit('https://news.example/');

    expect(gate.requests).toHaveLength(1);
  });

  it('allows an origin the user allowed for the session, from then on', async () => {
    const { visit, sessions } = sessionWorld({ blockThirdParty: true });

    expect(
      (await sessions.guard({ url: 'https://news.example/a.js', kind: 'subresource', top: TOP }))
        .allowed,
    ).toBe(false);

    await visit('https://news.example/');

    expect(
      (await sessions.guard({ url: 'https://news.example/a.js', kind: 'subresource', top: TOP }))
        .allowed,
    ).toBe(true);
  });

  it('is off by default: a subresource for another public origin goes through, and nobody is asked', async () => {
    const { sessions, gate } = sessionWorld();

    expect(await sessions.guard({ url: THIRD, kind: 'subresource', top: TOP })).toEqual({
      allowed: true,
      url: THIRD,
      scope: 'public',
    });
    expect(gate.requests).toEqual([]);
  });

  it('keeps the URL policy and the block list first, strict or not', async () => {
    const { sessions } = sessionWorld({ blockThirdParty: true, blocked: ['https://shop.example'] });

    expect(
      (await sessions.guard({ url: 'http://127.0.0.1/x', kind: 'subresource', top: TOP })).allowed,
    ).toBe(false);
    expect((await sessions.guard({ url: OWN, kind: 'subresource', top: TOP })).allowed).toBe(false);
  });
});
