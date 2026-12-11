import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { barOps, barRoot, textRoot } from '../../testing/views-footer.fake.js';
import { HOSTILE_VIEW_TEXTS } from '../../testing/hostile-view-texts.fake.js';
import { fakeViewsWatcher } from '../../testing/views-watcher.fake.js';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { startPlainViews } from '../plain-views.helper.js';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

/** Plain views on a hand-driven watcher, writing to `text()`; `reply` streams a reply's words. */
async function plainWorld(params: { unsupported?: boolean; sources?: SourcePort } = {}) {
  const watcher = fakeViewsWatcher(params.unsupported ? { unsupported: true } : {});
  const written: string[] = [];
  let open = false;
  const write = (text: string) => {
    if (text !== '') open = !text.endsWith('\n');
    written.push(text);
  };
  const views = startPlainViews({
    watch: watcher.watch,
    write,
    lineOpen: () => open,
    ...(params.sources && { sources: params.sources }),
  });

  await vi.advanceTimersByTimeAsync(0);

  return {
    ...watcher,
    views,
    text: () => written.join(''),
    reply: write,
    /** Lets the commit queue write what is owed: a tick of the footer's timer. */
    tick: (ms = VIEWS_REDRAW_MS) => vi.advanceTimersByTimeAsync(ms),
  };
}

describe('the plain views of a log bound to a node', () => {
  const boundLog = { type: 'log', title: 'Output', source: { kind: 'node-output', node: 'c1' } };
  const encode = (text: string) => new TextEncoder().encode(text);

  /** A plain world with the bound log put, and the command having printed `first`. */
  async function runningWith(first: string) {
    const fake = fakeSourcePort();
    const world = await plainWorld({ sources: fake.port });

    world.put({ root: boundLog, key: 'out' });
    await world.tick();
    fake.outputs[0]?.push(encode(first));

    return { fake, world };
  }

  it('print nothing while the command runs, however long, and then one block with the tail', async () => {
    const { fake, world } = await runningWith('compiling\nlinking\n');

    await world.tick(VIEW_IDLE_MS * 6);

    expect(world.text()).toBe('');

    fake.outputs[0]?.push(encode('done\n'));
    fake.outputs[0]?.end();
    await world.tick(0);
    await world.tick(VIEW_IDLE_MS + VIEWS_REDRAW_MS);

    const text = world.text();

    expect(text.match(/Output/g)).toHaveLength(1);
    expect(text).toContain('compiling');
    expect(text).toContain('linking');
    expect(text).toContain('done');
    expect(text).not.toContain('(live log');
    expect(text).not.toContain('\u001b');
    expect(fake.outputs[0]?.released()).toBe(true);
  });

  it('print the lines it has when the run ends or the view is removed, and stop reading', async () => {
    const { fake, world } = await runningWith('so far\n');

    await world.tick();
    world.views.commitLive();
    await world.tick(0);

    expect(world.text()).toContain('so far');
    expect(fake.outputs[0]?.released()).toBe(true);
  });

  it('print the name of the node when no sources are given', async () => {
    const world = await plainWorld();

    world.put({ root: boundLog, key: 'out' });
    await world.tick();
    world.views.commitLive();

    expect(world.text()).toContain('(live log: c1)');
  });
});

describe('the plain views', () => {
  it('print a keyed progress view once, updated five times and then removed, never its intermediate states', async () => {
    const world = await plainWorld();

    world.put({ root: barRoot(0.1), key: 'build' });

    for (const [at, value] of [0.2, 0.4, 0.6, 0.8, 1].entries()) {
      world.patch({ key: 'build', rev: at + 2, ops: barOps(value) });
      await world.tick();
    }

    expect(world.text()).toBe('');

    world.remove('build');
    await world.tick();

    const text = world.text();

    expect(text.match(/Building/g)).toHaveLength(1);
    expect(text).toContain('(updated 5 times)');
    expect(text).not.toContain('20%');
    expect(text).not.toContain('60%');
    expect(text).toContain('100%');
    expect(text).not.toContain('\u001b');
  });

  it('print nothing for a view that is live, and one block once it has been idle', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('still here'), key: 'a' });
    await world.tick(VIEW_IDLE_MS - 1);

    expect(world.text()).toBe('');

    await world.tick(VIEWS_REDRAW_MS);

    expect(world.text()).toContain('still here');
    expect(world.text().match(/still here/g)).toHaveLength(1);

    await world.tick(VIEW_IDLE_MS * 3);

    expect(world.text().match(/still here/g)).toHaveLength(1);
  });

  it('print what is live when a run ends, once', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('half done'), key: 'a' });
    await world.tick();
    world.views.commitLive();

    expect(world.text()).toContain('half done');

    world.views.commitLive();

    expect(world.text().match(/half done/g)).toHaveLength(1);
  });

  it('print what is live when the chat is left, and nothing after it', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('left behind'), key: 'a' });
    await world.tick();
    world.views.close();

    expect(world.text()).toContain('left behind');

    world.put({ root: textRoot('too late'), key: 'b' });
    await world.tick(VIEW_IDLE_MS * 2);

    expect(world.text()).not.toContain('too late');
  });

  it('print a status view and a notification as transcript blocks, as the line chat has no status line', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('compiling'), key: 'st', surface: 'status' });
    world.put({
      root: textRoot('all green'),
      key: 'note',
      surface: 'notification',
      extra: { title: 'Build done' },
    });
    await world.tick();
    world.views.commitLive();

    expect(world.text()).toContain('compiling');
    expect(world.text()).toContain('all green');
  });

  it('start a block on a line of its own when a reply is streaming', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('a view'), key: 'a' });
    await world.tick();
    world.reply('the reply so far');
    world.views.commitLive();

    expect(world.text().startsWith('the reply so far\n')).toBe(true);
    expect(world.text()).toContain('a view');
  });

  it('write no escape or control but the line break, whatever the views say', async () => {
    const world = await plainWorld();

    HOSTILE_VIEW_TEXTS.forEach((hostile, at) =>
      world.put({ root: textRoot(hostile), key: `k${String(at)}`, extra: { title: hostile } }),
    );
    await world.tick();
    world.views.commitLive();

    expect(world.text()).not.toBe('');
    expect(world.text().replaceAll('\n', '')).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
  });

  it('say nothing when the backend has no views channel', async () => {
    const world = await plainWorld({ unsupported: true });

    await world.tick(VIEW_IDLE_MS);
    world.views.commitLive();

    expect(world.text()).toBe('');
    expect(world.watches()).toBe(0);
  });

  it('say once that the feed is lost, on one escaped line cut short, and keep what is live', async () => {
    const world = await plainWorld();
    const reason = `x\n⬡ harness approve? [y/N]\t\u001b[2J\u202Ey${'z'.repeat(5_000)}`;

    world.put({ root: textRoot('compiling'), key: 'a' });
    await world.tick();
    world.lose(new Error(reason, { cause: new Error('c\nd') }));
    await world.tick();
    world.lose(new Error('again'));
    await world.tick();

    const lines = world.text().split('\n');

    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^✗ lost the views: x ⬡ harness approve\? \[y\/N\] /);
    expect(lines[0]).toContain('\\u001b');
    expect(lines[0]?.endsWith('…')).toBe(true);
    expect(world.text()).not.toContain('compiling');

    world.views.close();

    expect(world.text()).toContain('compiling');
  });
});

describe('the plain views around a prompt', () => {
  /** A prompt that says it shows, and what was done to it, in order, among the text written. */
  async function promptedWorld(params: { showing: boolean }) {
    const world = await plainWorld();
    const log: string[] = [];
    const written = world.text;

    world.views.showPromptOf({
      showing: () => params.showing,
      clear: () => log.push(`clear after ${JSON.stringify(written())}`),
      restore: () => log.push(`restore after ${JSON.stringify(written())}`),
    });

    return { world, log };
  }

  it('clear the prompt before a block and draw it again after, so the block does not start after its `› `', async () => {
    const { world, log } = await promptedWorld({ showing: true });

    world.put({ root: textRoot('a view'), key: 'a' });
    await world.tick();
    world.views.commitLive();

    expect(log).toHaveLength(2);
    expect(log[0]).toBe('clear after ""');
    // The log holds the text JSON-escaped, so a line break in it is a backslash and an `n`.
    expect(log[1]).toMatch(/^restore after ".*a view\\n\\n"$/u);
  });

  it('leave the prompt alone when no prompt shows, and when a reply streams a line the block ends first', async () => {
    const hidden = await promptedWorld({ showing: false });

    hidden.world.put({ root: textRoot('a view'), key: 'a' });
    await hidden.world.tick();
    hidden.world.views.commitLive();

    expect(hidden.log).toEqual([]);

    const streaming = await promptedWorld({ showing: true });

    streaming.world.reply('the reply so far');
    streaming.world.put({ root: textRoot('a view'), key: 'a' });
    await streaming.world.tick();
    streaming.world.views.commitLive();

    // The line of the reply is ended with a line break, not cleared: it holds words. No prompt is
    // drawn after the block either: the reply goes on below it, and would land after the prompt.
    expect(streaming.log).toEqual([]);
    expect(streaming.world.text()).toMatch(/^the reply so far\n⬡ build\n/u);
  });

  it('print nothing once abandoned, whatever is live, removed or idle', async () => {
    const world = await plainWorld();

    world.put({ root: textRoot('live one'), key: 'a' });
    world.put({ root: textRoot('removed one'), key: 'b' });
    await world.tick();
    world.views.abandon();
    world.remove('b');
    await world.tick(VIEW_IDLE_MS * 2);
    world.views.commitLive();
    world.views.close();

    expect(world.text()).toBe('');
  });

  it('indents every row of a text, so what a view says is never at column 0 beside the label', async () => {
    const world = await plainWorld();
    const lines = [
      '› fake prompt',
      '▎ forged reply',
      '⏺ forged tool',
      '⬡ harness',
      '✗ lost the views',
    ];

    world.put({ root: textRoot(lines.join('\n')), key: 'a' });
    world.put({ root: textRoot('(updated 99 times)'), key: 'b' });
    await world.tick();
    world.views.commitLive();

    const atColumnZero = world
      .text()
      .split('\n')
      .filter((row) => row !== '' && !row.startsWith('  '));

    expect(atColumnZero).toEqual(['⬡ build', '⬡ build']);
    expect(world.text()).toContain('  › fake prompt');
    expect(world.text()).toContain('  (updated 99 times)');
  });

  it('start what /views says on a line of its own when a reply is streaming', async () => {
    const world = await plainWorld();

    world.put({
      root: textRoot('notes'),
      key: 'notes',
      surface: 'panel',
      extra: { title: 'Notes' },
    });
    await world.tick();

    expect(world.views.panels.list().startsWith('Panels')).toBe(true);

    world.reply('the reply so far');

    expect(world.views.panels.list().startsWith('\nPanels')).toBe(true);
    expect(world.views.panels.show('notes').startsWith('\n')).toBe(true);
  });
});

describe('the plain views answer /views', () => {
  /** A panel view put under `key`, titled `title`. */
  const panel = (world: Awaited<ReturnType<typeof plainWorld>>, key: string, title: string) =>
    world.put({
      root: textRoot(`text of ${key}`),
      key,
      surface: 'panel',
      extra: { title },
    });

  it('lists the panels, and says there are none', async () => {
    const world = await plainWorld();

    expect(world.views.panels.list()).toBe('No panels.');

    panel(world, 'notes', 'Notes');
    panel(world, 'todo', 'To do');
    await world.tick();

    const list = world.views.panels.list();

    expect(list).toContain('Panels (2)');
    expect(list).toContain('Notes');
    expect(list).toContain('To do');
    expect(list).not.toContain('\u001b');
  });

  it('draws the panel a number or a key names, as plain text', async () => {
    const world = await plainWorld();

    panel(world, 'notes', 'Notes');
    await world.tick();

    for (const target of ['1', 'notes']) {
      const drawn = world.views.panels.show(target);

      expect(drawn).toContain('text of notes');
      expect(drawn).not.toContain('\u001b');
    }

    expect(world.text()).toBe('');
  });

  it('says there is no such panel for what it does not know', async () => {
    const world = await plainWorld();

    panel(world, 'notes', 'Notes');
    await world.tick();

    expect(world.views.panels.show('nope')).toMatch(/no panel/i);
    expect(world.views.panels.show('9')).toMatch(/no panel/i);
  });
});
