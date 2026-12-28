import { describe, expect, it } from 'vitest';
import { eventLogPage, readLog } from '../../testing/event-log.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';
import { never, pause } from '../../testing/pause.fake.js';

const executable = await findSystemBrowser();

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'a page that tries to print', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => ({
        // What the page finds when it asks for the function that prints, in each way it can.
        '/print': html(
          () => `${eventLogPage()}<script>
            const frame = document.createElement('iframe');
            document.body.append(frame);
            const natives = [window.print, frame.contentWindow.print, window[0].print]
              .filter((print) => String(print).includes('[native code]')).length;
            window.print();
            frame.contentWindow.print();
            document.title = 'natives ' + natives;
          </script>`,
        ),
      }),
    });

    it('has no function that prints, in its own window or in a frame it makes', async () => {
      await world.page.goto({ url: world.server.url('/print'), signal: never });
      await pause(300);

      expect((await world.page.location()).title).toBe('natives 0');
      // Asking to print ran no code of the page, and nothing of it is left to answer.
      expect(await readLog({ page: world.page, signal: never })).toEqual([]);
    });
  },
);
