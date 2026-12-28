import { describe, expect, it } from 'vitest';
import type { ConsoleEntry } from '../browser-driver.types.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const stillSignal = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'what a page tells of itself', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => ({
        '/missing': (_request, response) => {
          response.writeHead(404, {
            'content-type': 'text/plain',
            'set-cookie': 'sid=secret-cookie',
          });
          response.end('not here');
        },
        '/broken': (_request, response) => {
          response.writeHead(500, { 'content-type': 'text/plain' });
          response.end('oops');
        },
        '/noisy': html(
          () => `<script>
            console.log('hello', { a: 1 });
            console.error('bad thing');
            setTimeout(() => { throw new Error('boom'); }, 0);
            fetch('/missing?token=abc123&user=me#frag', { headers: { Authorization: 'Bearer sk-secret' } });
            fetch('/broken', { method: 'POST', body: 'password=hunter2' });
            fetch('http://169.254.169.254/latest/meta-data').catch(() => 0);
          </script>`,
        ),
        '/flood': html(
          () =>
            `<script>for (let i = 0; i < 300; i += 1) console.log('line ' + i + ' ' + 'x'.repeat(800));</script>`,
        ),
        '/chatty': html(() => `<script>setInterval(() => console.log('still here'), 3);</script>`),
        '/quiet': html('<p>quiet</p>', 'Quiet'),
        '/cors-line': html(
          () =>
            `<script>fetch('http://localhost:' + location.port + '/missing?token=abc123&user=me#frag').catch(() => 0); console.log('see http://x.test/p?secret=s3#h');</script>`,
        ),
      }),
    });

    const take = async () => await world.page.takeConsole();
    const text = (entries: ConsoleEntry[]) => JSON.stringify(entries);

    it('shows no query, fragment or user in the lines the browser writes itself, nor in what the page logs', async () => {
      await world.page.goto({ url: world.server.url('/cors-line'), signal: stillSignal });
      await wait(700);

      const { entries } = await take();
      const shown = text(entries);

      expect(shown).toContain('/missing');
      expect(shown).toContain('http://x.test/p');

      for (const secret of ['abc123', 'user=me', 'frag', 's3', '#h']) {
        expect(shown).not.toContain(secret);
      }
    });

    it('tells what a page logged, threw and failed to load, and empties the console when read', async () => {
      await world.page.goto({ url: world.server.url('/noisy'), signal: stillSignal });
      await wait(600);

      const { entries, dropped } = await take();

      expect(dropped).toBe(0);
      expect(entries).toContainEqual({
        kind: 'console',
        level: 'log',
        text: 'hello {a: 1}',
      });
      expect(entries).toContainEqual({ kind: 'console', level: 'error', text: 'bad thing' });
      expect(entries).toContainEqual({ kind: 'error', text: 'boom' });
      expect(entries).toContainEqual({
        kind: 'request',
        method: 'GET',
        url: world.server.url('/missing'),
        status: 404,
        failure: null,
      });
      expect(entries).toContainEqual({
        kind: 'request',
        method: 'POST',
        url: world.server.url('/broken'),
        status: 500,
        failure: null,
      });
      expect(entries).toContainEqual({
        kind: 'request',
        method: 'GET',
        url: 'http://169.254.169.254/latest/meta-data',
        status: null,
        failure: 'blocked',
      });
      expect((await take()).entries).toEqual([]);
    });

    it('never shows a query, a fragment, a header, a cookie or a body', async () => {
      await world.page.goto({ url: world.server.url('/noisy'), signal: stillSignal });
      await wait(600);

      const shown = text((await take()).entries);

      for (const secret of [
        'abc123',
        'user=me',
        'frag',
        'sk-secret',
        'secret-cookie',
        'hunter2',
        'Authorization',
        'not here',
      ]) {
        expect(shown).not.toContain(secret);
      }
    });

    it('keeps the last entries of a flood and counts the ones it let go, each cut', async () => {
      await world.page.goto({ url: world.server.url('/flood'), signal: stillSignal });
      await wait(600);

      const { entries, dropped } = await take();

      expect(entries).toHaveLength(200);
      expect(dropped).toBe(100);
      expect(entries.at(-1)).toMatchObject({ kind: 'console' });
      expect((entries.at(-1) as { text: string }).text.startsWith('line 299')).toBe(true);
      expect(entries.every((entry) => entry.kind !== 'console' || entry.text.length <= 501)).toBe(
        true,
      );
    });

    it('hears nothing from a page that was replaced, however much it goes on saying', async () => {
      await world.page.goto({ url: world.server.url('/chatty'), signal: stillSignal });
      await wait(200);
      await take();
      // A visit to a more private address replaces the page: what the old one says is not heard.
      await world.page.goto({ url: world.server.localUrl('/quiet'), signal: stillSignal });
      await wait(500);

      expect((await take()).entries).toEqual([]);
    });
  },
);
