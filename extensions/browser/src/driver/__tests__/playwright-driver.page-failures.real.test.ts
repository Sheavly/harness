import { describe, expect, it } from 'vitest';
import { never, pause } from '../../testing/pause.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  startPageServer,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();

/** An address on this network whose server has just stopped, so a connection to it is refused. */
async function stoppedServer(): Promise<string> {
  const server = await startPageServer();
  const url = server.url('/gone');

  await server.close();

  return url;
}

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a page that fails to load something', executable }),
  () => {
    let dead = '';
    const world = useRealBrowser({
      executable: executable!,
      routes: () => ({
        '/asks': html(
          () => `<script>fetch('${dead}', { mode: 'no-cors' }).catch(() => {
          document.title = 'refused';
        });</script>`,
        ),
      }),
    });

    it('tells the host nothing: the page sees the failure, and the browser is fine', async () => {
      dead = await stoppedServer();

      await world.page.goto({ url: world.server.url('/asks'), signal: never });

      for (let waited = 0; waited < 50; waited += 1) {
        if ((await world.page.location()).title === 'refused') {
          break;
        }

        await pause(100);
      }

      expect((await world.page.location()).title).toBe('refused');
      expect(world.problems).toEqual([]);
    });
  },
);
