import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { CHROME_ARGS, CONTEXT_OPTIONS } from '../driver/driver.constants.js';
import { prepareProfileDir } from '../driver/profile-dir.helper.js';
import type { RawChrome } from './testing.types.js';

/**
 * A real browser started with what the driver starts it with, and nothing of the driver's request
 * serving: no route, no guard, no init script. It shows what the browser's own options and its
 * profile stop by themselves, and what the context options allow. `browserArgs` and
 * `contextOptions` are what to start it with; the defaults are the driver's.
 */
export async function launchRawChrome(params: {
  executable: string;
  browserArgs?: readonly string[];
  contextOptions?: Partial<typeof CONTEXT_OPTIONS>;
  prepareProfile?: boolean;
}): Promise<RawChrome> {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sheavly-test-raw-'));

  if (params.prepareProfile ?? true) {
    await prepareProfileDir(profileDir);
  }

  const context = await chromium.launchPersistentContext(profileDir, {
    ...CONTEXT_OPTIONS,
    ...params.contextOptions,
    executablePath: params.executable,
    headless: true,
    args: ['--no-sandbox', ...(params.browserArgs ?? CHROME_ARGS)],
    timeout: 30_000,
  });
  const page = context.pages()[0] ?? (await context.newPage());

  return {
    profileDir,
    goto: async (url) => {
      await page.goto(url);
    },
    evaluate: (script) => page.evaluate(script),
    close: async () => {
      await context.close();
      await rm(profileDir, { recursive: true, force: true });
    },
  };
}
