import { describe, expect, it } from 'vitest';
import { findBrowserExecutable } from '../browser-executable.helper.js';
import { WELL_KNOWN_BROWSERS } from '../driver.constants.js';
import { BrowserUnavailableError } from '../driver.errors.js';

const only =
  (...files: string[]) =>
  async (file: string) =>
    files.includes(file);

describe('finding the browser to start', () => {
  it('uses the one the setting names', async () => {
    expect(
      await findBrowserExecutable({
        configured: '/opt/mine/chrome',
        isRunnable: only('/opt/mine/chrome'),
      }),
    ).toBe('/opt/mine/chrome');
  });

  it('does not look elsewhere when the program the setting names cannot be run', async () => {
    await expect(
      findBrowserExecutable({
        configured: '/opt/mine/chrome',
        isRunnable: only(...WELL_KNOWN_BROWSERS),
      }),
    ).rejects.toBeInstanceOf(BrowserUnavailableError);
  });

  it('takes the first usual place that has one, in order', async () => {
    const second = WELL_KNOWN_BROWSERS[1]!;
    const third = WELL_KNOWN_BROWSERS[2]!;

    expect(await findBrowserExecutable({ configured: '', isRunnable: only(third, second) })).toBe(
      second,
    );
  });

  it('says how to install one when there is none, and never downloads', async () => {
    const failure = await findBrowserExecutable({ configured: '', isRunnable: only() }).catch(
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toBeInstanceOf(BrowserUnavailableError);
    expect((failure as Error).message).toContain('Install Google Chrome or Chromium');
    expect((failure as Error).message).toContain('No browser is downloaded');
  });

  it('knows Chrome and Chromium on Linux, macOS and Windows', () => {
    expect(WELL_KNOWN_BROWSERS.some((file) => file.includes('google-chrome'))).toBe(true);
    expect(WELL_KNOWN_BROWSERS.some((file) => file.includes('/Applications/'))).toBe(true);
    expect(WELL_KNOWN_BROWSERS.some((file) => file.includes('chrome.exe'))).toBe(true);
  });
});
