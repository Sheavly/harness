import { afterEach, describe, expect, it } from 'vitest';
import { commandOpened, outputText } from '@sheavly/client/testing/frames.fake';
import { MAX_TAIL_BYTES } from '@sheavly/protocol/subscription/subscription.constants';
import { HOSTILE_VIEW_TEXTS, strayCharactersOf } from '../../testing/hostile-view-texts.fake.js';
import { until } from '../../testing/tree-feed.fake.js';
import { viewsFeed } from '../../testing/views-feed.fake.js';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { showing } from '../testing/follow-show.fake.js';
import { followWorld } from '../testing/follow-world.fake.js';

const CTRL_C = '\u0003';
const TASK = '00000000-0000-4000-8000-000000000001';
const SESSION = { id: 'helper', rootId: 'helper', depth: 1 };

afterEach(() => {
  process.exitCode = undefined;
});

const anchoredTo = (node: string) => ({ anchor: { node } });

/** Lets the footer's timer run, which draws and writes what the views owe (`VIEWS_REDRAW_MS`). */
const settle = () => new Promise((resolve) => setTimeout(resolve, 3 * VIEWS_REDRAW_MS));

const count = (text: string, part: string) => text.split(part).length - 1;

/** A follower of `helper` on a backend serving `views`, up and listening to the views. */
async function started(views: ReturnType<typeof viewsFeed> | null = viewsFeed()) {
  const world = followWorld({ views });
  const shown = showing({ world, node: 'helper' });

  await shown.started();

  return { world, shown };
}

/** The followed agent's whole run, one reply, and its end. */
function sayHello(world: ReturnType<typeof followWorld>) {
  const { helper } = world;
  const done = { seq: 2, type: 'done', reason: 'completed', session: SESSION } as const;

  helper.runStarted({ cause: 'prompt', messageId: TASK, text: 'Say hello' });
  helper.event({ event: { seq: 1, type: 'text_delta', text: 'Hello there.\n' } });
  helper.event({ event: done });
  helper.closed();
}

/**
 * What a screen drew without what moves with time: the spinner's frame, the seconds worked, and a
 * frame drawn again (a loaded machine draws more of them). Two runs of one conversation compare
 * equal on this, not on the raw bytes.
 */
function steady(drawn: string): string {
  const lines = drawn
    .replace(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/gu, '⠋')
    .replace(/working · \d+s/g, 'working · 0s')
    .split('\n');

  return lines.filter((line, at) => line !== lines[at - 1]).join('\n');
}

const leave = async (shown: ReturnType<typeof showing>) => {
  await shown.type(CTRL_C);
  await shown.done;
};

describe('the views of a followed sub-agent', () => {
  it('draw a view anchored to it and write it once, with how often it changed', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.put({ key: 'build', content: 'Compiling 1', extra: anchoredTo('helper') });
    views.patch({ key: 'build', content: 'Compiling 2' });
    views.patch({ key: 'build', content: 'Compiling 3' });
    await settle();
    views.remove('build');
    await until(() => shown.text().includes('(updated 2 times)'));
    await leave(shown);

    expect(count(shown.text(), 'Compiling 3')).toBe(1);
    expect(shown.text()).toContain('(updated 2 times)');
    expect(shown.text()).not.toContain('Compiling 1');
    expect(shown.failure()).toBeUndefined();
  });

  it('ignore a view anchored to another node and a view with no anchor', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.put({ key: 'other', content: 'for another agent', extra: anchoredTo('elsewhere') });
    views.put({ key: 'free', content: 'for nobody' });
    views.put({ key: 'mine', content: 'for the followed one', extra: anchoredTo('helper') });
    await settle();
    views.remove('other');
    views.remove('free');
    views.remove('mine');
    // A tick of the footer's timer after the others were removed: they would be written by now.
    await settle();
    await leave(shown);

    expect(shown.text()).not.toContain('for another agent');
    expect(shown.text()).not.toContain('for nobody');
    expect(shown.text()).toContain('for the followed one');
  });

  it('write the last state of a view whose anchor moves off the followed node, as it reads as removed', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.put({ key: 'build', content: 'last state', extra: anchoredTo('helper') });
    await settle();
    views.put({ key: 'build', content: 'moved away', extra: anchoredTo('elsewhere') });
    await settle();
    await settle();
    // Written while the user is still there, not when they leave.
    expect(shown.settled()).toBe(false);
    expect(count(shown.text(), 'last state')).toBe(1);

    await leave(shown);

    expect(shown.text()).not.toContain('moved away');
  });

  it('are not lost as a status or a panel view: with no status line to spare they are transcript views', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.put({
      key: 'st',
      content: 'a status view',
      extra: { ...anchoredTo('helper'), surface: 'status' },
    });
    views.put({
      key: 'pn',
      content: 'a panel view',
      extra: { ...anchoredTo('helper'), surface: 'panel', title: 'Notes' },
    });
    await settle();
    await leave(shown);

    expect(shown.text()).toContain('a status view');
    expect(shown.text()).toContain('a panel view');
  });

  it('are written when the followed agent’s run ends, once', async () => {
    const views = viewsFeed();
    const { world, shown } = await started(views);

    views.put({ key: 'build', content: 'half done', extra: anchoredTo('helper') });
    await settle();
    world.helper.runStarted({ cause: 'prompt', messageId: TASK, text: 'Build it' });
    world.helper.event({ event: { seq: 1, type: 'done', reason: 'completed', session: SESSION } });
    await settle();

    // Written when the run ended, with the user still there.
    expect(shown.settled()).toBe(false);
    expect(count(shown.text(), 'half done')).toBe(1);

    await leave(shown);

    expect(count(shown.text(), 'half done')).toBe(1);
  });

  it('are written when the followed agent ends, before the notice that says so', async () => {
    const views = viewsFeed();
    const { world, shown } = await started(views);

    views.put({ key: 'build', content: 'still building', extra: anchoredTo('helper') });
    await settle();
    world.helper.closed();
    await until(() => shown.text().includes('sub-agent ended'));
    await leave(shown);

    const text = shown.text();

    expect(count(text, 'still building')).toBe(1);
    expect(text.indexOf('still building')).toBeLessThan(text.indexOf('sub-agent ended'));
  });

  it('are written when the user leaves', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.put({ key: 'build', content: 'on leaving', extra: anchoredTo('helper') });
    views.patch({ key: 'build', content: 'on leaving' });
    await settle();
    await leave(shown);

    // The note is only in the block written to the scrollback, never in the live footer.
    expect(shown.text()).toContain('(updated 1 time)');
    expect(count(shown.text(), 'on leaving')).toBe(1);
  });
});

describe('a followed sub-agent when the views cannot be followed', () => {
  it('says once that the feed was lost, and leaves the exit code as it was', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    views.failed();
    await until(() => shown.text().includes('lost the views'));
    await settle();
    await leave(shown);

    expect(count(shown.text(), 'lost the views')).toBe(1);
    expect(process.exitCode).toBeUndefined();
    expect(shown.failure()).toBeUndefined();
  });

  it('says nothing when the server has no views channel, an older one', async () => {
    const { shown } = await started(null);

    await settle();
    await leave(shown);

    expect(shown.text()).not.toContain('views');
    expect(process.exitCode).toBeUndefined();
    expect(shown.failure()).toBeUndefined();
  });

  it('shows what the agent did, the same, whether or not the server has a views channel', async () => {
    const outputs: string[] = [];

    for (const views of [null, viewsFeed()]) {
      const world = followWorld({ views });

      sayHello(world);

      const shown = showing({ world, node: 'helper' });

      await shown.started();
      await until(() => shown.text().includes('sub-agent ended'));
      await leave(shown);
      outputs.push(shown.drawn());
    }

    expect(outputs[0]).toContain('Hello there.');
    expect(steady(outputs[1] ?? '')).toBe(steady(outputs[0] ?? ''));
  });
});

describe('a log bound to a node in a view of a followed sub-agent', () => {
  const boundLog = {
    type: 'log',
    title: 'Command output',
    source: { kind: 'node-output', node: 'c3' },
  };

  it('shows the output of that node and reads it only from its tail, while the view is live', async () => {
    const views = viewsFeed();
    const { world, shown } = await started(views);
    const command = world.channels.of('c3');

    command.raw(commandOpened('c3'));
    command.raw(outputText({ name: 'c3', offset: 0, text: 'built a\nbuilt b\n' }));
    views.put({ key: 'cmd', content: 'x', extra: { ...anchoredTo('helper'), root: boundLog } });
    await until(() => shown.text().includes('built b'));
    await leave(shown);

    const asked = world
      .subscriptions()
      .flatMap(({ subscriptions }) => subscriptions)
      .filter(({ channel }) => channel === 'c3');

    expect(asked).toEqual([{ channel: 'c3', from: `tail:${String(MAX_TAIL_BYTES)}` }]);
    expect(world.subscriptions().every(({ approvals }) => approvals === undefined)).toBe(true);
    // Reads only: the model names, the channels, and the tree once to know what kind of node the
    // log binds.
    expect(new Set(world.routes())).toEqual(
      new Set(['getConversation', 'streamChannels', 'getTree']),
    );
    expect(world.routes().filter((route) => route === 'getTree')).toHaveLength(1);
  });
});

describe('a hostile view of a followed sub-agent', () => {
  it('puts no control character on the screen, whatever its text says', async () => {
    const views = viewsFeed();
    const { shown } = await started(views);

    for (const [at, text] of HOSTILE_VIEW_TEXTS.entries()) {
      views.put({ key: `h${String(at)}`, content: text, extra: anchoredTo('helper') });
    }

    await settle();

    for (const at of HOSTILE_VIEW_TEXTS.keys()) views.remove(`h${String(at)}`);

    await settle();
    await leave(shown);

    // The text was drawn (what is left of it) and none of its escapes took effect.
    expect(shown.text()).toContain('red');
    expect(strayCharactersOf(shown.text().replace(/[\n\r]/g, ''))).toEqual([]);
    expect(shown.drawn()).not.toContain('\u001b]0;pwned');
    expect(shown.drawn()).not.toContain('\u001b]8;;http://evil');
  });
});
