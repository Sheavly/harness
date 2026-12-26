import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  findSystemBrowser,
  launchParamsFor,
  policyGuard,
  realBrowserTitle,
} from '../../testing/real-browser.fake.js';
import { HeadedLaunchFailedError } from '../driver.errors.js';
import { PlaywrightDriver } from '../playwright-driver.service.js';

const executable = await findSystemBrowser();

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.skipIf(!executable)(
  realBrowserTitle({
    title: 'a browser asked for with a window on a machine with none',
    executable,
  }),
  () => {
    it('starts without a window, once, and says so, instead of failing', async () => {
      // No display at all: a launch with a window cannot succeed, whatever the machine has.
      vi.stubEnv('DISPLAY', '');
      vi.stubEnv('WAYLAND_DISPLAY', '');

      const problems: unknown[] = [];
      const { launch, remove } = await launchParamsFor({
        executablePath: executable!,
        guard: policyGuard(),
        onProblem: (caughtError) => problems.push(caughtError),
      });
      const browser = await new PlaywrightDriver().launch({ ...launch, headless: false });

      try {
        const page = await browser.openPage();

        await page.goto({ url: 'about:blank', signal: new AbortController().signal });
        expect(problems).toHaveLength(1);
        expect(problems[0]).toBeInstanceOf(HeadedLaunchFailedError);
        expect((problems[0] as Error).message).toBe(
          'The browser could not open a window, so it runs without one.',
        );
      } finally {
        await browser.close({ graceMs: 3000 });
        await remove();
      }
    }, 60_000);

    it('does not retry, and reports nothing, when it was asked to run without a window', async () => {
      const problems: unknown[] = [];
      const { launch, remove } = await launchParamsFor({
        executablePath: '/nonexistent/chrome',
        guard: policyGuard(),
        onProblem: (caughtError) => problems.push(caughtError),
      });

      await expect(new PlaywrightDriver().launch({ ...launch, headless: true })).rejects.toThrow();
      expect(problems).toEqual([]);
      await remove();
    });
  },
);
