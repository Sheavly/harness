import { existsSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { PAGE_FAILURE_MESSAGES } from '../../driver/driver.constants.js';
import { MAX_BROWSERS } from '../../session/browser-sessions.constants.js';
import { agentWorld, siteOf } from '../../testing/agent-world.fake.js';

describe('a browser for each agent', () => {
  it('gives each agent its own process, profile and page', async () => {
    const world = await agentWorld();
    const { mainBrowser, testerBrowser } = await world.pair();

    expect(world.driver.browsers).toHaveLength(2);
    expect(mainBrowser.params.profileDir).not.toBe(testerBrowser.params.profileDir);
    expect(mainBrowser.page.visited).toEqual([siteOf('main')]);
    expect(testerBrowser.page.visited).toEqual([siteOf('tester')]);
  });

  it('reuses the browser of an agent for its next call', async () => {
    const world = await agentWorld();

    await world.open(world.main, 'one');
    await world.call(world.main, 'browser_navigate', { url: siteOf('two') });

    expect(world.driver.browsers).toHaveLength(1);
    expect(world.driver.browsers[0]?.page.visited).toEqual([siteOf('one'), siteOf('two')]);
  });

  it('never blocks an agent on another: one waits on its page while the other navigates', async () => {
    const world = await agentWorld();
    const { tester, mainBrowser, testerBrowser } = await world.pair();
    const mainPage = mainBrowser.page;
    const original = mainPage.goto.bind(mainPage);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    mainPage.goto = async (params) => {
      await held;

      return original(params);
    };

    const slow = world.call(world.main, 'browser_navigate', { url: siteOf('main-two') });
    const quick = await world.call(tester, 'browser_navigate', { url: siteOf('tester-two') });

    expect(quick.isError).toBe(false);
    expect(testerBrowser.page.visited).toEqual([siteOf('tester'), siteOf('tester-two')]);
    expect(mainPage.visited).toEqual([siteOf('main')]);

    release();

    expect((await slow).isError).toBe(false);
    expect(mainPage.visited).toEqual([siteOf('main'), siteOf('main-two')]);
    expect(testerBrowser.page.visited).toEqual([siteOf('tester'), siteOf('tester-two')]);
  });

  it('keeps the console and the size of each agent to itself', async () => {
    const world = await agentWorld();
    const { tester, mainBrowser, testerBrowser } = await world.pair();

    mainBrowser.page.consoleEntries = [{ kind: 'console', level: 'log', text: 'only for main' }];
    await world.call(tester, 'browser_resize', { width: 500, height: 600 });

    const testerConsole = await world.call(tester, 'browser_console');
    const mainConsole = await world.call(world.main, 'browser_console');

    expect(testerConsole.content).not.toContain('only for main');
    expect(mainConsole.content).toContain('only for main');
    expect(testerBrowser.page.resized).toHaveLength(1);
    expect(mainBrowser.page.resized).toEqual([]);
  });

  it('shows the browser of each agent under that agent, as work it owns', async () => {
    const world = await agentWorld();
    const { tester } = await world.pair();
    const running = world.harness.tasks.list().filter((task) => task.status === 'running');
    const ownedBy = (agent: { id: typeof tester.id }) =>
      running.filter((task) => world.harness.tasks.getOwned({ id: task.id, sessionId: agent.id }));

    expect(running).toHaveLength(2);
    expect(ownedBy(world.main)).toHaveLength(1);
    expect(ownedBy(tester)).toHaveLength(1);
  });

  it('holds every agent to the same block list, which is the user’s and shared', async () => {
    const world = await agentWorld({
      settings: { 'browser.blocked-origins': ['https://blocked.example.com'] },
    });
    const tester = world.agent();
    const url = 'https://blocked.example.com/';

    expect((await world.call(world.main, 'browser_open', { url })).isError).toBe(true);
    expect((await world.call(tester, 'browser_open', { url })).isError).toBe(true);
    expect(world.driver.browsers).toHaveLength(0);
  });
});

describe('the limit on browsers alive at once', () => {
  it('fails a call past it with a fixed message, starts nothing and queues nothing', async () => {
    const world = await agentWorld();

    await world.full();

    expect(world.alive()).toHaveLength(MAX_BROWSERS);

    const past = await world.open(world.agent(), 'past');

    expect(past.isError).toBe(true);
    expect(past.content).toContain('Too many browsers are open at once (at most 4');
    expect(past.content).toContain('browser_close');
    expect(world.driver.browsers).toHaveLength(MAX_BROWSERS);
  });

  it('keeps a place for the main agent: sub-agents together never take the last one', async () => {
    const world = await agentWorld();

    await world.fill(MAX_BROWSERS - 1);

    const refused = await world.open(world.agent(), 'one-too-many');

    expect(refused.isError).toBe(true);
    expect(refused.content).toContain('one place is kept for the main agent');
    expect((await world.open(world.main, 'main')).isError).toBe(false);
    expect(world.alive()).toHaveLength(MAX_BROWSERS);
  });

  it('is freed by browser_close, so the next call may start one', async () => {
    const world = await agentWorld();
    const [first] = await world.full();
    const waiting = world.agent();

    expect((await world.open(waiting, 'x')).isError).toBe(true);

    await world.call(first!, 'browser_close');

    expect((await world.open(waiting, 'x')).isError).toBe(false);
    expect(world.alive()).toHaveLength(MAX_BROWSERS);
  });
});

describe('the end of a browser', () => {
  it('comes with the end of its agent, and leaves the others alone', async () => {
    const world = await agentWorld();
    const { tester, mainBrowser, testerBrowser } = await world.pair();
    const profile = testerBrowser.params.profileDir;

    world.harness.sessions.end({ id: tester.id, state: 'completed' });
    await vi.waitFor(() => expect(testerBrowser.closeCalls).toHaveLength(1));
    await vi.waitFor(() => expect(existsSync(profile)).toBe(false));

    expect(mainBrowser.closeCalls).toEqual([]);
    expect(existsSync(mainBrowser.params.profileDir)).toBe(true);

    const again = await world.open(tester, 'again');

    expect(again.isError).toBe(true);
    expect(again.content).toContain(PAGE_FAILURE_MESSAGES['page-closed']);
    expect(world.driver.browsers).toHaveLength(2);
  });

  it('frees its place for another agent', async () => {
    const world = await agentWorld();
    const [first] = await world.full();
    const waiting = world.agent();

    world.harness.sessions.end({ id: first!.id, state: 'completed' });
    await vi.waitFor(() => expect(world.alive()).toHaveLength(MAX_BROWSERS - 1));
    await vi.waitFor(async () => {
      expect((await world.open(waiting, 'x')).isError).toBe(false);
    });
  });

  it('is not reported as a success to a call whose session ended while its browser started', async () => {
    const world = await agentWorld();
    const tester = world.agent();
    let release: () => void = () => undefined;

    world.driver.holdLaunch = new Promise<void>((resolve) => {
      release = resolve;
    });

    const pending = world.open(tester, 'late');

    await vi.waitFor(() => expect(world.harness.tasks.list()).toHaveLength(1));
    world.harness.sessions.end({ id: tester.id, state: 'completed' });
    release();

    const result = await pending;

    expect(result.isError).toBe(true);
    expect(result.content).toContain(PAGE_FAILURE_MESSAGES['page-closed']);
    await vi.waitFor(() => expect(world.driver.browsers[0]?.closeCalls).toHaveLength(1));
  });

  it('comes with the deactivation of the extension, for every agent, with nothing left behind', async () => {
    const world = await agentWorld();
    const { mainBrowser, testerBrowser } = await world.pair();
    const profiles = [mainBrowser, testerBrowser].map((browser) => browser.params.profileDir);

    await world.host.deactivate();

    expect(world.alive()).toEqual([]);
    expect(profiles.map((profile) => existsSync(profile))).toEqual([false, false]);
  });
});
