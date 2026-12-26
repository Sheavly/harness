import { describe, expect, it } from 'vitest';
import { refNamed } from '../../testing/snapshot-ref.fake.js';
import { clickOnce, element } from '../../testing/page-calls.fake.js';
import {
  findSystemBrowser,
  html,
  realBrowserTitle,
  useRealBrowser,
} from '../../testing/real-browser.fake.js';

const executable = await findSystemBrowser();
const noAbort = new AbortController().signal;

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'the keyboard and the options of a page', executable }),
  () => {
    const world = useRealBrowser({
      executable: executable!,
      limits: { actionTimeoutMs: 6000, requestTimeoutMs: 3000 },
      routes: () => ({
        '/keys': html(
          () => `<form id="f">
              <input id="one" aria-label="First"><input id="two" aria-label="Second">
              <input id="three" aria-label="Third"><button id="send">Send</button>
            </form>
            <dialog id="d" open><p>A dialog</p><button id="close" onclick="d.close()">Close</button></dialog>
            <script>
              const say = (text) => { document.title = text; };
              document.addEventListener('focusin', (event) => say('focus ' + event.target.id));
              document.addEventListener('keydown', (event) => {
                if (event.key === 'Escape') { d.close(); say('escaped'); }
              });
              f.addEventListener('submit', (event) => { event.preventDefault(); say('submitted'); });
              two.addEventListener('input', () => say('second ' + JSON.stringify(two.value)));
            </script>`,
        ),
        '/select': html(
          () => `<select id="s" aria-label="Colour">
              <option value="r">Red</option><option value="g">Green</option><option value="b">Blue</option>
            </select>
            <div id="not" aria-label="Not a select">plain</div>
            <script>
              s.addEventListener('change', () => { document.title = 'chosen ' + s.value; });
            </script>`,
        ),
      }),
    });

    const refFor = async (label: string) =>
      refNamed(await world.page.snapshot({ maxBytes: 20_000, signal: noAbort }), label);
    const title = async () => (await world.page.location()).title;

    it('moves the focus with Tab and back with Shift+Tab, and Escape closes the dialog', async () => {
      await world.page.goto({ url: world.server.url('/keys'), signal: noAbort });
      await world.page.click({
        target: element(await refFor('First')),
        options: clickOnce(),
        signal: noAbort,
      });
      expect(await title()).toBe('focus one');

      await world.page.press({ key: 'Tab', signal: noAbort });
      expect(await title()).toBe('focus two');

      await world.page.press({ key: 'Shift+Tab', signal: noAbort });
      expect(await title()).toBe('focus one');

      await world.page.press({ key: 'Escape', signal: noAbort });
      expect(await title()).toBe('escaped');
      expect(await world.page.snapshot({ maxBytes: 20_000, signal: noAbort })).not.toContain(
        'A dialog',
      );
    });

    it('submits a form with Enter, and edits with the select-all and delete keys', async () => {
      await world.page.goto({ url: world.server.url('/keys'), signal: noAbort });

      const second = await refFor('Second');

      await world.page.type({ ref: second, text: 'hello', submit: false, signal: noAbort });
      expect(await title()).toBe('second "hello"');

      await world.page.press({ key: 'Control+a', signal: noAbort });
      await world.page.press({ key: 'Backspace', signal: noAbort });
      expect(await title()).toBe('second ""');

      await world.page.press({ key: 'x', signal: noAbort });
      expect(await title()).toBe('second "x"');

      await world.page.press({ key: 'Enter', signal: noAbort });
      expect(await title()).toBe('submitted');
    });

    it('chooses an option by its value, and by its label', async () => {
      await world.page.goto({ url: world.server.url('/select'), signal: noAbort });

      const colour = await refFor('Colour');

      await world.page.select({ ref: colour, choice: { value: 'g' }, signal: noAbort });
      expect(await title()).toBe('chosen g');

      await world.page.select({ ref: colour, choice: { label: 'Blue' }, signal: noAbort });
      expect(await title()).toBe('chosen b');
    });

    it('fails for an option that is not there, and for an element that is not a select', async () => {
      await world.page.goto({ url: world.server.url('/select'), signal: noAbort });
      await expect(
        world.page.select({
          ref: await refFor('Colour'),
          choice: { value: 'nope' },
          signal: noAbort,
        }),
      ).rejects.toMatchObject({ code: 'element-not-found' });
      await expect(
        world.page.select({
          ref: await refFor('Not a select'),
          choice: { value: 'g' },
          signal: noAbort,
        }),
      ).rejects.toMatchObject({ code: 'element-not-found' });
    });
  },
);
