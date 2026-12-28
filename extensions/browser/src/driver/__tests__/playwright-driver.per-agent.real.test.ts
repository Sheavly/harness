import { existsSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  findSystemBrowser,
  html,
  launchParamsFor,
  loopbackNetwork,
  policyGuard,
  realBrowserTitle,
  startPageServer,
} from '../../testing/real-browser.fake.js';
import type { PageServer } from '../../testing/testing.types.js';
import type { DriverBrowser, DriverPage } from '../browser-driver.types.js';
import { PlaywrightDriver } from '../playwright-driver.service.js';

const executable = await findSystemBrowser();
const never = new AbortController().signal;
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Agent = { browser: DriverBrowser; page: DriverPage; profileDir: string };

describe.skipIf(!executable)(
  realBrowserTitle({ title: 'two browsers of one process, one for each agent', executable }),
  () => {
    let server: PageServer;
    const agents: Agent[] = [];
    // The two agents of the first test, by who they are: the order they start in is not fixed.
    const pair: { first?: Agent; second?: Agent } = {};
    const removals: (() => Promise<void>)[] = [];

    /** A browser of its own, started the way the extension starts one, beside the others. */
    async function startAgent(): Promise<Agent> {
      const { launch, remove } = await launchParamsFor({
        executablePath: executable!,
        guard: policyGuard(),
      });

      removals.push(remove);

      const browser = await new PlaywrightDriver(loopbackNetwork()).launch(launch);
      const agent = { browser, page: await browser.openPage(), profileDir: launch.profileDir };

      agents.push(agent);

      return agent;
    }

    const textOf = (agent: Agent) => agent.page.text({ maxBytes: 5000, signal: never });

    beforeAll(async () => {
      server = await startPageServer({
        '/login': (_request, response) => {
          response.setHeader('set-cookie', 'sid=secret-of-the-first');
          response.setHeader('content-type', 'text/html');
          response.end('<html><body>logged in</body></html>');
        },
        '/who': (request, response) => {
          response.setHeader('content-type', 'text/html');
          response.end(`<html><body>cookie:${request.headers.cookie ?? 'none'}</body></html>`);
        },
        '/log-first': html(`<script>console.log('said by the first')</script>`),
        '/log-second': html(`<script>console.log('said by the second')</script>`),
      });
    }, 60_000);

    afterAll(async () => {
      await Promise.all(agents.map((agent) => agent.browser.close({ graceMs: 3000 })));
      await Promise.all(removals.map((remove) => remove()));
      await server.close();
    });

    it('keep their pages, consoles and cookies apart while both are open', async () => {
      const [first, second] = await Promise.all([startAgent(), startAgent()]);

      Object.assign(pair, { first, second });

      expect(first.profileDir).not.toBe(second.profileDir);

      await Promise.all([
        first.page.goto({ url: server.url('/log-first'), signal: never }),
        second.page.goto({ url: server.url('/log-second'), signal: never }),
      ]);
      await wait(500);

      expect((await first.page.location()).url).toContain('/log-first');
      expect((await second.page.location()).url).toContain('/log-second');
      expect(JSON.stringify(await first.page.takeConsole())).toContain('said by the first');
      expect(JSON.stringify(await second.page.takeConsole())).not.toContain('said by the first');

      await first.page.goto({ url: server.url('/login'), signal: never });
      await first.page.goto({ url: server.url('/who'), signal: never });
      await second.page.goto({ url: server.url('/who'), signal: never });

      expect(await textOf(first)).toContain('sid=secret-of-the-first');
      expect(await textOf(second)).toContain('cookie:none');
    }, 60_000);

    it('end one at a time: closing the first leaves the second working and its folder alone', async () => {
      const { first, second } = pair;

      await first!.browser.close({ graceMs: 3000 });
      await second!.page.goto({ url: server.url('/who'), signal: never });

      expect(await textOf(second!)).toContain('cookie:none');
      expect(existsSync(second!.profileDir)).toBe(true);
    }, 60_000);
  },
);
