import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = path.join(import.meta.dirname, '..', '..');
const DOORS = new Set([
  'driver/playwright-driver.service.ts',
  // The running browser: the requests it serves, its pages and its windows.
  'driver/playwright-browser.service.ts',
  'driver/playwright-page.service.ts',
  // What every page is held to whatever it does: its dialogs, downloads, sockets and documents.
  'driver/playwright-page-guards.service.ts',
  // What a page does to its document: read it, and act on it with the pointer and the keyboard.
  'driver/playwright-page-actions.service.ts',
  // The pointer, the keyboard and the fingers of a page: what it does with input.
  'driver/playwright-page-pointer.service.ts',
  'driver/playwright-page-input.service.ts',
  'driver/playwright-page-touch.service.ts',
  // Where a move through the history would go, read from the browser.
  'driver/playwright-page-history.service.ts',
  // What a page told of itself: its console, its errors and its failed requests.
  'driver/playwright-page-console.service.ts',
  // The size the agent set for the page area, kept for the page that takes a page's place.
  'driver/playwright-page-viewport.service.ts',
  // Reads who made a request from what the library shows of it.
  'driver/playwright-request.service.ts',
  'driver/playwright-relay-route.service.ts',
  // Lets the browser make a streamed request through the proxy, with a ticket.
  'driver/playwright-stream.service.ts',
  // Types only: the page's view of its browser.
  'driver/playwright-page.types.ts',
]);

async function productionSources(): Promise<{ file: string; text: string }[]> {
  const entries = await readdir(SRC, { withFileTypes: true, recursive: true });
  const files = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith('.ts'))
    .map((entry) => path.relative(SRC, path.join(entry.parentPath, entry.name)))
    .filter((file) => !file.includes('__tests__') && !file.startsWith('testing'));

  return Promise.all(
    files.map(async (file) => ({ file, text: await readFile(path.join(SRC, file), 'utf8') })),
  );
}

describe('nothing outside the Playwright driver files can drive a browser', () => {
  it('imports playwright-core only in the driver files', async () => {
    const importing = (await productionSources())
      .filter(({ text }) => /from 'playwright(-core)?'|require\('playwright/u.test(text))
      .map(({ file }) => file);

    expect(new Set(importing)).toEqual(DOORS);
  });

  it('calls no browser, page or context method that navigates or intercepts outside them', async () => {
    const calls =
      /\.(goto|newPage|newContext|route|unroute|routeWebSocket|setContent|launch|launchPersistentContext)\(/u;
    const offenders = (await productionSources())
      .filter(({ file }) => !DOORS.has(file))
      // The port's own methods (`page.goto` of a DriverPage) are the guarded ones.
      .filter(({ text }) =>
        calls.test(text.replaceAll(/\b(page|driver|this)\.(goto|launch)\(/gu, '')),
      )
      .map(({ file }) => file);

    expect(offenders).toEqual([]);
  });
});
