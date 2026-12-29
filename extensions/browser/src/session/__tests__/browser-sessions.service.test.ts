import { describe, expect, it } from 'vitest';
import { until } from '@sheavly/testing/wait/until.fake';
import { DownloadRefusedError, PageActionError } from '../../driver/driver.errors.js';
import { sessionWorld } from '../../testing/session-world.fake.js';

describe('the one browser of a session', () => {
  it('starts on the first use, as background work of a service kind owned by the main session', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');

    const [task] = world.tasks.list(world.owner);

    expect(world.tasks.list()).toHaveLength(1);
    expect(task).toMatchObject({ kind: 'service', status: 'running', command: 'browser' });
    expect(world.driver.browsers).toHaveLength(1);
  });

  it('reuses the browser and its page for every later use', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');
    await world.visit('https://example.com/two');

    expect(world.driver.browsers).toHaveLength(1);
    expect(world.driver.browsers[0]?.page.visited).toEqual([
      'https://example.com/',
      'https://example.com/two',
    ]);
  });

  it('starts one browser when two calls ask at once', async () => {
    const world = sessionWorld();

    await Promise.all([world.visit('https://example.com/a'), world.visit('https://example.com/b')]);

    expect(world.driver.browsers).toHaveLength(1);
  });

  it('starts it with the settings, the program found for them and a fresh profile folder', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');

    expect(world.driver.browsers[0]?.params).toMatchObject({
      headless: true,
      executablePath: '/fake/chrome',
      profileDir: world.made[0],
      sandbox: true,
      limits: { actionTimeoutMs: 15000, maxPages: 1 },
    });
    expect(world.removed).toEqual([]);
  });

  it('closes the browser and removes the profile when its work is cancelled', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');

    const [task] = world.tasks.list();

    await world.tasks.cancel(task!.id);

    expect(world.driver.browsers[0]?.closeCalls).toEqual([25]);
    expect(world.removed).toEqual(world.made);
  });

  it('closes the browser when the session that owns it ends', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');
    await world.tasks.cancelSession(world.owner);

    expect(world.driver.browsers[0]?.closeCalls).toHaveLength(1);
    expect(world.removed).toEqual(world.made);
  });

  it('closes the browser when the extension is deactivated, and starts none afterwards', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');
    await world.sessions.dispose();

    expect(world.driver.browsers[0]?.closeCalls).toHaveLength(1);
    expect(world.removed).toEqual(world.made);
    await expect(world.visit('https://example.com/')).rejects.toMatchObject({
      code: 'page-closed',
    });
    expect(world.driver.browsers).toHaveLength(1);
  });

  it('closes on request, and the next use starts a new browser with a new profile', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');
    await world.sessions.close();
    await world.visit('https://example.com/');

    expect(world.driver.browsers).toHaveLength(2);
    expect(world.made).toHaveLength(2);
    expect(world.made[0]).not.toBe(world.made[1]);
    expect(world.removed).toEqual([world.made[0]]);
  });

  it('ends its work when the browser crashes, and the next use starts a new one', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com/');
    world.driver.browsers[0]?.crash();
    await until(() => world.tasks.list().every((task) => task.status !== 'running'));
    await world.visit('https://example.com/');

    expect(world.driver.browsers).toHaveLength(2);
    expect(world.removed).toEqual([world.made[0]]);
  });

  it('removes the profile and fails the call when the browser cannot start, then tries again', async () => {
    const world = sessionWorld();

    world.driver.failure = new Error('no browser');

    await expect(world.visit('https://example.com/')).rejects.toThrow('no browser');
    expect(world.removed).toEqual(world.made);

    world.driver.failure = undefined;

    expect((await world.visit('https://example.com/')).url).toBe('https://example.com/');
  });

  it('reports a profile that cannot be removed, and still closes the browser and ends its work', async () => {
    const world = sessionWorld({ failRemoval: true });

    await world.visit('https://example.com/');
    await world.sessions.dispose();

    expect(world.driver.browsers[0]?.closeCalls).toHaveLength(1);
    expect(world.problems.map((problem) => (problem as Error).message)).toEqual([
      'the folder is busy',
    ]);
    await until(() => world.tasks.list().every((task) => task.status !== 'running'));
  });
});

describe('calls on the one page', () => {
  it('take turns: one is never started while another is running', async () => {
    const world = sessionWorld();
    const order: string[] = [];
    const call = (name: string, wait: number) =>
      world.sessions.act({
        context: world.context(),
        run: async () => {
          order.push(`${name} start`);
          await new Promise((resolve) => setTimeout(resolve, wait));
          order.push(`${name} end`);
        },
      });

    await Promise.all([call('a', 30), call('b', 1)]);

    expect(order).toEqual(['a start', 'a end', 'b start', 'b end']);
  });

  it('stop waiting for their turn when cancelled, and do not run', async () => {
    const world = sessionWorld();
    const cancel = new AbortController();
    const slow = world.sessions.act({
      context: world.context(),
      run: () => new Promise((resolve) => setTimeout(resolve, 60)),
    });
    let ran = false;
    const waiting = world.sessions.act({
      context: world.context(cancel.signal),
      run: async () => {
        ran = true;
      },
    });

    cancel.abort();

    await expect(waiting).rejects.toBeInstanceOf(PageActionError);
    await slow;
    expect(ran).toBe(false);
  });

  it('keep a refused download from the host, and report what fails in the browser', async () => {
    const world = sessionWorld();

    await world.visit('https://example.com');

    const report = world.driver.browsers[0]?.params.onProblem;
    // A hung browser times out: that is no page's failure, and the host must hear of it.
    const hung = new DOMException('the browser did not close', 'TimeoutError');

    report?.(new DownloadRefusedError());
    report?.(hung);

    expect(world.problems).toEqual([hung]);
  });
});
