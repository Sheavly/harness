import { describe, expect, it } from 'vitest';
import { clickOnce, element } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  policyGuard,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { refNamed } from '../../testing/snapshot-ref.fake.js';

const executable = await findSystemBrowser();
const signalNone = new AbortController().signal;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'moving through the history of a page', executable }),
  () => {
    const blockedPaths: string[] = [];
    const blocked = { paths: blockedPaths };
    const guard = policyGuard();
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      // The guard of a session would refuse an address the user blocked after it was visited.
      guard: (request) =>
        blocked.paths.some((path) => request.url.includes(path))
          ? Promise.resolve({ allowed: false })
          : guard(request),
      routes: () => ({
        '/one': html('<p>one</p>', 'One'),
        '/two': html('<p>two</p>', 'Two'),
        '/private': html('<p>private</p>', 'Private'),
        '/form': html('<form method="post" action="/posted"><button>Send</button></form>', 'Form'),
        '/posted': html('<p>posted</p>', 'Posted'),
        '/get-form': html('<form action="/posted"><button>Look</button></form>', 'Get form'),
      }),
    });

    const lanUrl = (path: string) => `http://lan.test:${world.server.port}${path}`;
    const visit = (url: string) => world.page.goto({ url, signal: signalNone });
    const move = (which: 'back' | 'forward' | 'reload') =>
      world.page.history({ move: which, signal: signalNone });
    const hitsOf = (path: string) => world.server.hits.filter((hit) => hit === path).length;

    it('goes back, forward and loads again, within one level of the addresses', async () => {
      blocked.paths.length = 0;
      await visit(world.server.url('/one'));
      await visit(world.server.url('/two'));

      expect((await move('back')).title).toBe('One');
      expect((await move('forward')).title).toBe('Two');

      const before = hitsOf('/two');

      expect((await move('reload')).title).toBe('Two');
      expect(hitsOf('/two')).toBe(before + 1);
    });

    it('says there is nothing earlier or later at the ends of the history', async () => {
      await visit(world.server.url('/one'));
      await visit(world.server.url('/two'));
      await expect(move('forward')).rejects.toMatchObject({ code: 'no-later-page' });

      // The page has the history of the tests before this one: back to its very first page.
      let ended: unknown;

      for (let steps = 0; steps < 20 && ended === undefined; steps += 1) {
        try {
          await move('back');
        } catch (caughtError) {
          ended = caughtError;
        }
      }

      expect(ended).toMatchObject({ code: 'no-earlier-page' });
      expect((await world.page.location()).url).not.toBe('about:blank');
    });

    it('never loads the answer to a form again, by a reload or by a move to it, so no form is sent twice', async () => {
      blocked.paths.length = 0;
      await visit(world.server.url('/form'));

      const ref = refNamed(
        await world.page.snapshot({ maxBytes: 20_000, signal: signalNone }),
        'Send',
      );

      expect(
        (await world.page.click({ target: element(ref), options: clickOnce(), signal: signalNone }))
          .title,
      ).toBe('Posted');

      const sent = hitsOf('/posted');

      await expect(move('reload')).rejects.toMatchObject({ code: 'would-resend-form' });
      expect((await move('back')).title).toBe('Form');
      await expect(move('forward')).rejects.toMatchObject({ code: 'would-resend-form' });
      expect(hitsOf('/posted')).toBe(sent);
      expect((await world.page.location()).title).toBe('Form');
    });

    it('leaves the answer to a form of method GET alone as well: the history cannot tell it from a post', async () => {
      blocked.paths.length = 0;
      await visit(world.server.url('/get-form'));

      const ref = refNamed(
        await world.page.snapshot({ maxBytes: 20_000, signal: signalNone }),
        'Look',
      );

      await world.page.click({ target: element(ref), options: clickOnce(), signal: signalNone });
      await expect(move('reload')).rejects.toMatchObject({ code: 'would-resend-form' });
    });

    it.each([
      ['public', (path: string) => world.server.url(path)],
      ['local network', lanUrl],
    ])(
      'does not go back to this machine from a page that was %s: the page stays, and the address is never asked',
      async (_name, narrower) => {
        await visit(world.server.localUrl('/private'));

        const asked = hitsOf('/private');

        await visit(narrower('/one'));

        await expect(move('back')).rejects.toMatchObject({ code: 'blocked' });
        expect((await world.page.location()).url).toBe(narrower('/one'));
        expect(hitsOf('/private')).toBe(asked);
      },
    );

    it('does not go back to this machine from a page on the local network either, nor forward', async () => {
      await visit(lanUrl('/one'));
      await visit(lanUrl('/two'));
      await move('back');
      await visit(world.server.url('/one'));

      // A page that has run a public document may not return to the local network by history.
      await expect(move('back')).rejects.toMatchObject({ code: 'blocked' });
      expect((await world.page.location()).url).toBe(world.server.url('/one'));
    });

    it('has no history behind a page that was replaced by a visit to a more private address', async () => {
      await visit(world.server.url('/one'));
      await visit(world.server.localUrl('/private'));

      await expect(move('back')).rejects.toMatchObject({ code: 'no-earlier-page' });
      expect((await world.page.location()).title).toBe('Private');
    });

    it('does not go back to an address the user has blocked since', async () => {
      await visit(world.server.url('/one'));
      await visit(world.server.url('/two'));
      blocked.paths.push('/one');

      try {
        await expect(move('back')).rejects.toMatchObject({ code: 'blocked' });
        expect((await world.page.location()).title).toBe('Two');
      } finally {
        blocked.paths.length = 0;
      }
    });
  },
);
