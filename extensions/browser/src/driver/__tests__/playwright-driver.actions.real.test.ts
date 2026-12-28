import { describe, expect, it } from 'vitest';
import { clickOnce, element } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  useRealBrowser,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;

const page = (title: string, body: string) => html(body, title);

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'acting on a page in a real browser', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 3000 },
      routes: (live) => ({
        '/form': page(
          'Form',
          `<h1>Search</h1><input aria-label="Query" id="q"><button onclick="document.title = 'clicked'">Go</button>
         <form action="/submitted"><input aria-label="Terms" name="q"></form>
         <button disabled>Off</button>
         <a href="/to-public">public</a> <a href="/to-private">private</a>`,
        ),
        '/submitted': page('Submitted', 'done'),
        '/to-public': (_request, response) => {
          response.writeHead(302, {
            location: `http://app.example.com:${live.server.port}/landed`,
          });
          response.end();
        },
        '/to-private': (_request, response) => {
          response.writeHead(302, {
            location: `http://127.0.0.1:${live.server.port}/secret-click`,
          });
          response.end();
        },
        '/landed': page('Landed', 'arrived'),
      }),
    });
    const secretHits = () => world.server.hits.filter((hit) => hit.startsWith('/secret'));
    const refOf = async (role: string) => {
      const snapshot = await world.page.snapshot({ maxBytes: 20_000, signal: never });
      const line = snapshot.split('\n').find((each) => each.includes(role));

      return /\[ref=([A-Za-z0-9]+)\]/u.exec(line ?? '')?.[1] ?? '';
    };
    const open = () => world.page.goto({ url: world.server.url('/form'), signal: never });

    it('reads the page as a tree with a reference for each element to act on', async () => {
      await open();

      const snapshot = await world.page.snapshot({ maxBytes: 20_000, signal: never });

      expect(snapshot).toContain('heading "Search"');
      expect(snapshot).toMatch(/button "Go" \[ref=[A-Za-z0-9]+\]/u);
      expect(snapshot).toMatch(/textbox "Query" \[ref=[A-Za-z0-9]+\]/u);
    });

    it('cuts the tree at the byte limit', async () => {
      await open();

      expect(
        Buffer.byteLength(await world.page.snapshot({ maxBytes: 40, signal: never })),
      ).toBeLessThanOrEqual(40);
    });

    it('clicks the element a reference names', async () => {
      await open();

      const location = await world.page.click({
        target: element(await refOf('button "Go"')),
        options: clickOnce(),
        signal: never,
      });

      expect(location.title).toBe('clicked');
    });

    it('types into an element and submits a form, which is a navigation through the guard', async () => {
      await open();

      const location = await world.page.type({
        ref: await refOf('textbox "Terms"'),
        text: 'hello',
        submit: true,
        signal: never,
      });

      expect(location.url).toBe(world.server.url('/submitted?q=hello'));
      expect(location.title).toBe('Submitted');
    });

    it('follows a link whose redirect leads to a public address', async () => {
      await open();

      const location = await world.page.click({
        target: element(await refOf('link "public"')),
        options: clickOnce(),
        signal: never,
      });

      expect(location.url).toBe(world.server.url('/landed'));
    });

    it('follows a link whose redirect leads to a refused address nowhere, and asks the server nothing', async () => {
      await open();
      await world.page.click({
        target: element(await refOf('link "private"')),
        options: clickOnce(),
        signal: never,
      });
      await new Promise((resolve) => setTimeout(resolve, 500));

      expect(secretHits()).toEqual([]);
    });

    it('refuses a reference that names no element, and one that is not a reference at all', async () => {
      await open();

      await expect(
        world.page.click({ target: element('zz99'), options: clickOnce(), signal: never }),
      ).rejects.toMatchObject({
        code: 'element-not-found',
      });
      await expect(
        world.page.click({
          target: element("e1'] >> text=x"),
          options: clickOnce(),
          signal: never,
        }),
      ).rejects.toMatchObject({
        code: 'element-not-found',
      });
    });

    it('says an element that is there but cannot be clicked (disabled, hidden) could not be used, within the time limit', async () => {
      await open();

      const started = performance.now();

      await expect(
        world.page.click({
          target: element(await refOf('button "Off"')),
          options: clickOnce(),
          signal: never,
        }),
      ).rejects.toMatchObject({ code: 'element-not-found' });
      expect(performance.now() - started).toBeLessThan(8000);
    });

    it('takes a JPEG of the window within the byte limit, and refuses to when it cannot', async () => {
      await open();

      const shot = await world.page.screenshot({ maxBytes: 500_000, signal: never });

      expect([...shot.subarray(0, 2)]).toEqual([0xff, 0xd8]);
      expect(shot.byteLength).toBeLessThanOrEqual(500_000);
      await expect(world.page.screenshot({ maxBytes: 100, signal: never })).rejects.toMatchObject({
        code: 'too-large',
      });
    });
  },
);
