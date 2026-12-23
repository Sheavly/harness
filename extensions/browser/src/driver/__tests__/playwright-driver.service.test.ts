import { describe, expect, it } from 'vitest';
import { BrowserUnavailableError } from '../driver.errors.js';
import { PlaywrightDriver } from '../playwright-driver.service.js';

describe('the Playwright driver', () => {
  it('refuses to start a browser that is not there, with a fixed message and no path', async () => {
    const missing = '/nonexistent/secret-folder/chrome';
    const failure = await new PlaywrightDriver()
      .launch({ executablePath: missing, headless: true })
      .catch((caughtError: unknown) => caughtError);

    expect(failure).toBeInstanceOf(BrowserUnavailableError);
    expect((failure as Error).message).toContain('browser.executable-path');
    expect((failure as Error).message).not.toContain('secret-folder');
    expect((failure as Error).message).toContain('No browser is downloaded');
  });
});
