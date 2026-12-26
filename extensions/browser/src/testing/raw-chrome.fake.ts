import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { chromeArgs } from '../driver/chrome-args.utils.js';
import { CONTEXT_OPTIONS } from '../driver/driver.constants.js';
import { StreamProxy } from '../driver/stream-proxy.service.js';
import { prepareProfileDir } from '../driver/profile-dir.helper.js';
import type { RawChrome } from './testing.types.js';

/**
 * A real browser started with what the driver starts it with, and nothing of the driver's request
 * serving: no route, no guard, no init script. It shows what the browser's own options and its
 * profile stop by themselves, and what the context options allow. `without` and
 * `contextOptions` are what to change; the defaults are the driver's.
 */
export async function launchRawChrome(params: {
  executable: string;
  /** Leaves out the arguments that contain this text, to see what they were stopping. */
  without?: string;
  contextOptions?: Partial<typeof CONTEXT_OPTIONS>;
  prepareProfile?: boolean;
}): Promise<RawChrome> {
  const profileDir = await mkdtemp(path.join(tmpdir(), 'sheavly-test-raw-'));
  // The proxy the driver starts the browser with, with nothing behind it: no page of a raw browser
  // holds a ticket, so it must carry nothing, and it counts what it refused.
  const proxy = new StreamProxy({
    network: { dispatcherFor: () => Promise.reject(new Error('a raw browser has no network')) },
    limits: { maxResponseBytes: 1000, requestTimeoutMs: 1000 },
    isCurrent: () => false,
    withCookies: () => Promise.resolve({}),
    storeCookies: () => Promise.resolve(),
  });

  await proxy.start();

  if (params.prepareProfile ?? true) {
    await prepareProfileDir(profileDir);
  }

  const context = await chromium.launchPersistentContext(profileDir, {
    ...CONTEXT_OPTIONS,
    ...params.contextOptions,
    executablePath: params.executable,
    headless: true,
    args: [
      '--no-sandbox',
      ...chromeArgs(proxy.port).filter((arg) => !params.without || !arg.includes(params.without)),
    ],
    timeout: 30_000,
  });
  const page = context.pages()[0] ?? (await context.newPage());

  return {
    profileDir,
    refusedByProxy: () => proxy.refusedCount(),
    goto: async (url) => {
      await page.goto(url);
    },
    evaluate: (script) => page.evaluate(script),
    close: async () => {
      await context.close();
      await proxy.stop();
      await rm(profileDir, { recursive: true, force: true });
    },
  };
}
