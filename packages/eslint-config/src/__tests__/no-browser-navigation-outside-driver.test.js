import { describe, expect, it } from 'vitest';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';
import { ruleIsErrorOn } from '../testing/coding-rule.fake.js';
import { harnessPlugin } from '../plugin.js';

const RULE = 'no-browser-navigation-outside-driver';
const tester = typescriptRuleTester({ ecmaVersion: 'latest', sourceType: 'module' });

/** The messages of the rule's entries, in order. */
const IMPORT = { messageId: 'm0' };
const PAGE_CALL = { messageId: 'm1' };
const LAUNCH = { messageId: 'm2' };
const GOTO = { messageId: 'm3' };
const SCRIPT = { messageId: 'm4' };
const OPEN = { messageId: 'm5' };
const CLIENT = { messageId: 'm6' };

tester.run(RULE, harnessPlugin.rules[RULE], {
  valid: [
    // The port: a page of the driver is asked to go somewhere with an object, and a browser is
    // opened through the driver.
    'await page.goto({ url, signal });',
    'const location = await page.goto({ url: screened.url, signal: execution.signal });',
    'const browser = await options.driver.launch(params);',
    'const page = await browser.openPage();',
    // Reading and acting on a page the port gave.
    'const text = await page.text({ maxBytes, signal }); await page.click({ ref, signal });',
    // Other things that share a name: a variable, a property that is not called, an array method.
    'const route = pick(list); const found = list.find(match); const r = router.route;',
    'const made = factory.newPage; const open = () => window.opener;',
    "const text = await page.evaluate(() => document.title); const n = await page.evaluate('1 + 1');",
    // Another package.
    "import { z } from 'zod'; import { chromium as name } from './browsers.js';",
    "const library = await import('./playwright-notes.js');",
    // Not the launch of a browser.
    'const run = jobs.launch(task); const w = chromium;',
    // Names that only look like the navigation or request calls.
    'const reload = true; const goBack = history; const forward = goForward;',
    // The port's own call takes sizes and a signal, and is made on a page of the driver.
    'await page.resize({ width, height, signal }); const setViewportSize = size;',
    'const exposeFunction = pick(list); const bound = exposeBinding;',
    // An alias is not seen (documented in rules.md): the call is of a bare name.
    'const send = page.exposeFunction; await send(name, handler);',
    'const found = cache.get(key); const made = request.url(); const m = request.method();',
    'const value = settings.request.timeout; const x = options.request;',
    'const run = chromium.executablePath(); const name = firefox.name();',
  ],
  invalid: [
    // An import, however reached.
    { code: "import { chromium } from 'playwright-core';", errors: [IMPORT] },
    { code: "import type { Page } from 'playwright-core';", errors: [IMPORT] },
    { code: "import * as playwright from 'playwright';", errors: [IMPORT] },
    { code: "import { chromium } from 'playwright-core/lib/x';", errors: [IMPORT] },
    { code: "export { chromium } from 'playwright-core';", errors: [IMPORT] },
    { code: "export * from 'playwright-core';", errors: [IMPORT] },
    { code: "const library = await import('playwright-core');", errors: [IMPORT] },
    { code: "const { chromium } = require('playwright-core');", errors: [IMPORT] },
    // A page, a context or an interception.
    { code: 'const page = await context.newPage();', errors: [PAGE_CALL] },
    { code: 'const context = await browser.newContext();', errors: [PAGE_CALL] },
    { code: "await context.route('**/*', handler);", errors: [PAGE_CALL] },
    { code: "await page.route('**/*', (route) => route.continue());", errors: [PAGE_CALL] },
    { code: "await page.unroute('**/*');", errors: [PAGE_CALL] },
    { code: 'await context.routeWebSocket(/.*/, handler);', errors: [PAGE_CALL] },
    { code: "await context.routeFromHAR('x.har');", errors: [PAGE_CALL] },
    { code: "await page.setContent('<script></script>');", errors: [PAGE_CALL] },
    { code: 'await chrome.launchPersistentContext(dir, options);', errors: [PAGE_CALL] },
    { code: 'await browserType.connectOverCDP(endpoint);', errors: [PAGE_CALL] },
    { code: "await context.addInitScript('window.x = 1');", errors: [PAGE_CALL] },
    { code: 'await this.context.newPage?.();', errors: [PAGE_CALL] },
    // A move of the page's history, a wait for an address, the headers of every request.
    { code: "await page.exposeFunction('send', (text) => post(text));", errors: [PAGE_CALL] },
    {
      code: "await context.exposeBinding('read', (source, key) => get(key));",
      errors: [PAGE_CALL],
    },
    { code: 'await this.page.exposeFunction(name, handler);', errors: [PAGE_CALL] },
    { code: 'await page.goBack();', errors: [PAGE_CALL] },
    { code: 'await page.goForward({ waitUntil: "load" });', errors: [PAGE_CALL] },
    { code: 'await this.page.reload();', errors: [PAGE_CALL] },
    { code: "await page.waitForURL('**/done');", errors: [PAGE_CALL] },
    { code: 'await frame.waitForURL(/done/);', errors: [PAGE_CALL] },
    { code: "await context.setExtraHTTPHeaders({ 'x-a': '1' });", errors: [PAGE_CALL] },
    { code: "await page.setExtraHTTPHeaders({ authorization: 'x' });", errors: [PAGE_CALL] },
    { code: 'await page.setViewportSize({ width: 3840, height: 2160 });', errors: [PAGE_CALL] },
    { code: 'await this.page.setViewportSize(size);', errors: [PAGE_CALL] },
    // A channel straight to the browser, which can send input and emulate a device.
    { code: 'const session = await context.newCDPSession(page);', errors: [PAGE_CALL] },
    {
      code: 'const session = await this.page.context().newCDPSession(this.page);',
      errors: [PAGE_CALL],
    },
    {
      code: "await session.send('Input.dispatchTouchEvent', params); await ctx.newCDPSession?.(p);",
      errors: [PAGE_CALL],
    },
    { code: 'const api = await request.newContext({ baseURL });', errors: [PAGE_CALL] },
    { code: 'const api = await playwright.request.newContext();', errors: [PAGE_CALL] },
    // A launch, or a connection to a browser that is already running.
    { code: 'const browser = await chromium.launch({ headless: true });', errors: [LAUNCH] },
    { code: 'const browser = await firefox.launch();', errors: [LAUNCH] },
    { code: 'const browser = await chromium.connect(endpoint);', errors: [LAUNCH] },
    { code: 'const server = await webkit.launchServer();', errors: [LAUNCH] },
    { code: 'const browser = await chromium.connectOverCDP(url);', errors: [PAGE_CALL, LAUNCH] },
    {
      code: 'const ctx = await chromium.launchPersistentContext(dir);',
      errors: [PAGE_CALL, LAUNCH],
    },
    // The request client of a page or a context, which sends with no guard.
    { code: "const answer = await page.request.get('https://x.test/');", errors: [CLIENT] },
    { code: "await context.request.post('https://x.test/', { data });", errors: [CLIENT] },
    { code: 'const body = await this.page.request.fetch(url);', errors: [CLIENT] },
    { code: 'await page.request.storageState();', errors: [CLIENT] },
    // Playwright's goto takes the address.
    { code: "await page.goto('https://example.com/');", errors: [GOTO] },
    { code: 'await page.goto(url, { waitUntil: "load" });', errors: [GOTO] },
    { code: 'await this.page.goto(target);', errors: [GOTO] },
    // A script that moves the page.
    { code: "await page.evaluate(() => { location.href = 'http://x.test/'; });", errors: [SCRIPT] },
    { code: 'await page.evaluate(\'location.href = "http://x.test/"\');', errors: [SCRIPT] },
    { code: 'await page.evaluate(\'window.open("http://x.test/")\');', errors: [SCRIPT] },
    { code: "await frame.evaluate(() => history.pushState({}, '', '/x'));", errors: [SCRIPT] },
    { code: "await page.evaluate(() => { location.replace('/x'); });", errors: [SCRIPT] },
    // A window.
    { code: "window.open('https://example.com/');", errors: [OPEN] },
  ],
});

const BROWSER = 'extensions/browser';
const on = (file) => ruleIsErrorOn({ rule: `harness/${RULE}`, folder: BROWSER, file });

// Pinned by path: a renamed driver file or a widened override changes these answers.
describe('no-browser-navigation-outside-driver in the browser extension', () => {
  it('is on for the code that is not the driver: sessions, tools, approval, policy', async () => {
    for (const file of [
      'src/session/browser-sessions.service.ts',
      'src/tools/browser-act.tool.ts',
      'src/approval/origin-approvals.service.ts',
      'src/url-policy/url-policy.utils.ts',
      'src/browser/browser.helper.ts',
      'src/driver/guarded-fetch.helper.ts',
      'src/driver/request-flow.helper.ts',
      'src/driver/browser-driver.types.ts',
    ]) {
      expect(await on(file), file).toBe(true);
    }
  });

  it('is off only in the driver files that call Playwright, named by their role', async () => {
    expect(await on('src/driver/playwright-driver.service.ts')).toBe(false);
    expect(await on('src/driver/playwright-page.service.ts')).toBe(false);
    expect(await on('src/driver/playwright-other.service.ts')).toBe(false);
    expect(await on('src/driver/other-driver.service.ts')).toBe(true);
    expect(await on('src/session/playwright-session.service.ts')).toBe(true);
  });

  it('is off in tests and fakes, which stand in for a browser and drive a real one', async () => {
    for (const file of [
      'src/driver/__tests__/playwright-driver.real.test.ts',
      'src/testing/real-browser.fake.ts',
    ]) {
      expect(await on(file), file).toBe(false);
    }
  });
});
