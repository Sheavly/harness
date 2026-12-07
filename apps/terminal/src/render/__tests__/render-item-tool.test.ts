import { describe, expect, it } from 'vitest';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { itemFeed, itemIdOf } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { batchOf, step } from '../../testing/steps.fake.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';
import { MAX_TRACKED_ITEMS } from '../render.constants.js';
import type { Renderer } from '../render.service.js';

const { toolStarted, toolDone } = itemFeed;
const build = { n: 1, callId: 'c1', description: 'Build' };
const lint = { n: 2, callId: 'c2', description: 'Lint' };
const BUILT = '⏺ Build  $ c1\n  ⎿ ✓ 2 chars · 0.3s\n    ok\n';
const turnEnd = (turn: number) =>
  feedItems().event({ seq: 0, type: 'turn_end', turn, stopReason: 'end_turn' });

describe('Renderer.item: a tool call as an item', () => {
  const setup = () => itemRenderer(createChatLook());

  it('draws the tool whole when it completes: its title, then its result', () => {
    const { hear, out } = setup();

    hear(toolStarted(build));
    expect(out()).toBe('');
    hear(toolDone(build));

    expect(out()).toBe(BUILT);
  });

  it('draws a stored item, which was never started, as it draws a live one', () => {
    const live = setup();
    const stored = setup();

    live.hear(toolStarted(build), toolDone(build));
    stored.hear(toolDone(build));

    expect(stored.out()).toBe(BUILT);
    expect(stored.out()).toBe(live.out());
  });

  it('draws what the same step draws as events, which hold a title until its result', () => {
    const fromEvents = setup();
    const fromItems = setup();
    const [started, result] = step('c1', 'Build');

    for (const event of [started, batchOf(started), result]) fromEvents.renderer.event(event);
    fromItems.hear(toolStarted(build), toolDone(build));

    expect(fromItems.out()).toBe(fromEvents.out());
  });

  it('draws tools in the order they settle, each under its own title', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolStarted(lint), toolDone(lint), toolDone(build));

    expect(out()).toBe(
      '⏺ Lint  $ c2\n  ⎿ ✓ 2 chars · 0.3s\n    ok\n⏺ Build  $ c1\n  ⎿ ✓ 2 chars · 0.3s\n    ok\n',
    );
  });

  it('draws a failed tool’s result in red words and keeps its message to expand', () => {
    const { hear, out, renderer } = setup();

    hear(
      toolDone({
        ...build,
        result: { content: 'cannot build\nline two\nline three', isError: true },
      }),
    );

    expect(out()).toContain('⏺ Build  $ c1\n  ⎿ ✗ cannot build · 0.3s\n');
    expect(out()).toContain('▸ 2 more lines · /errors 1');
    expect(renderer.failures.failures).toHaveLength(1);
    expect(renderer.latestExpandable).toBe('failure');
  });

  it('draws the title and the “running in background” line of a call that launched a task', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolDone({ ...build, launched: true }));

    expect(out()).toBe('⏺ Build  $ c1\n  ⎿ ↻ running in background as t1\n');
  });

  it('escapes the id of a launched task: it is the backend’s text', () => {
    const { hear, raw } = setup();

    hear(toolDone({ ...build, launched: true, taskId: 't\u001b]52;c;QUJD\u0007' }));

    // The look styles with colour sequences (`ESC [`), never with an operating system command.
    expect(raw().includes('\u001b]')).toBe(false);
    expect(raw().includes('\u0007')).toBe(false);
    expect(raw()).toContain('52;c;QUJD');
  });

  it('says a result was too large for a tool whose result was left out', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolDone({ ...build, omittedResult: 90_000 }));

    expect(out()).toBe('⏺ Build  $ c1\n  ⎿ ⚠ the result of run_command was too large to show\n');
  });

  it('draws a tool stopped before it settled as the failed result it holds', () => {
    const { hear, out } = setup();

    hear(
      toolStarted(build),
      toolDone({
        ...build,
        result: { content: 'Interrupted by the user', isError: true },
        reason: 'interrupted',
      }),
    );

    expect(out()).toBe('⏺ Build  $ c1\n  ⎿ ✗ Interrupted by the user · 0.3s\n');
  });

  it('draws an item with no result at all as a failed one that says how the call ended', () => {
    const { hear, out } = setup();

    hear(toolDone({ ...build, bare: true, reason: 'failed' }));

    expect(out()).toBe(
      '⏺ Build  $ c1\n  ⎿ ✗ the call ended failed before it returned a result · 0.0s\n',
    );
  });

  it('escapes terminal controls in the description it draws', () => {
    const { hear, out } = setup();

    hear(toolDone({ ...build, description: 'a\u001b[2Jb' }));

    expect(out()).not.toContain('\u001b');
    expect(out()).toContain('⏺ a\\u001b[2Jb');
  });

  it('draws the title at completion in the plain log too, which does not pair steps', () => {
    const { hear, out } = itemRenderer(logLook);

    hear(toolStarted(build), toolDone(build));

    expect(out()).toBe('\n⏺ Build  $ c1\n    ✓ 2 chars · 0.3s\n');
  });
});

describe('Renderer.item: the tools running', () => {
  const ids = (renderer: Renderer) => renderer.running.map(({ id }) => id);

  it('lists a tool from its start to its completion, keyed by its item id, replacing the list each time', () => {
    const { hear, renderer } = itemRenderer(createChatLook());
    const none = renderer.running;

    hear(toolStarted(build));
    const one = renderer.running;

    expect(one).not.toBe(none);
    expect(one).toMatchObject([{ id: itemIdOf(1), description: 'Build' }]);
    expect(one[0]?.startedAt).toBeGreaterThan(0);

    hear(toolStarted(lint));
    expect(ids(renderer)).toEqual([itemIdOf(1), itemIdOf(2)]);

    hear(toolDone(build));
    expect(ids(renderer)).toEqual([itemIdOf(2)]);
    expect(renderer.running).not.toBe(one);
  });

  it('keeps two tools that share a call id apart: completing one leaves the other', () => {
    const { hear, renderer } = itemRenderer(createChatLook());
    const again = { n: 2, callId: 'c1', description: 'Build again' };

    hear(toolStarted(build), toolStarted(again), toolDone(build));

    expect(ids(renderer)).toEqual([itemIdOf(2)]);
  });

  it('keys a tool that has no call id by its item id too', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    hear(toolStarted({ n: 7 }));
    expect(ids(renderer)).toEqual([itemIdOf(7)]);

    hear(toolDone({ n: 7 }));
    expect(ids(renderer)).toEqual([]);
  });

  it('counts a start told again, as a snapshot tells an item in progress, once', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    hear(toolStarted(build), toolStarted(build));

    expect(ids(renderer)).toEqual([itemIdOf(1)]);
  });

  it('does not start a tool again when its start is told after its completion', () => {
    const { hear, renderer, out } = itemRenderer(createChatLook());

    hear(toolStarted(build), toolDone(build), toolStarted(build), toolDone(build));

    expect(ids(renderer)).toEqual([]);
    expect(out()).toBe(BUILT);
  });

  it('escapes the description of a running tool: the status line prints it', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    hear(toolStarted({ n: 1, description: 'run \u001b]52;c;QUJD\u0007' }));

    const shown = renderer.running[0]?.description ?? '';

    expect(shown.includes('\u001b')).toBe(false);
    expect(shown.includes('\u0007')).toBe(false);
    expect(shown).toContain('52;c;QUJD');
  });

  it('tracks no more than MAX_TRACKED_ITEMS tools at once: a flood of starts is not held', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    for (let n = 1; n <= MAX_TRACKED_ITEMS + 50; n++) hear(toolStarted({ n }));

    expect(renderer.running).toHaveLength(MAX_TRACKED_ITEMS);
    // One past the cap is drawn only when it completes.
    hear(toolDone({ n: MAX_TRACKED_ITEMS + 10 }));
    expect(renderer.running).toHaveLength(MAX_TRACKED_ITEMS);
  });

  it('keeps the same list when the completed tool was not running: a stored reader', () => {
    const { hear, renderer } = itemRenderer(createChatLook());
    const before = renderer.running;

    hear(toolDone(build));

    expect(renderer.running).toBe(before);
  });

  it('forgets the tools when the run ends', () => {
    const { hear, renderer } = itemRenderer(createChatLook());

    hear(toolStarted(build), feedItems().done());

    expect(renderer.running).toEqual([]);
  });
});

describe('Renderer.item: the parallel line', () => {
  const setup = () => itemRenderer(logLook);

  it('is drawn when the turn ends if more than one tool was started in it', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolStarted(lint));
    expect(out()).not.toContain('in parallel');
    hear(turnEnd(0));

    expect(out()).toContain('  ⎿ 2 tools in parallel\n');
  });

  it('counts the tools of each turn apart, and says nothing of a turn with one', () => {
    const { hear, out } = setup();

    hear(toolStarted({ ...build, turn: 0 }), toolStarted({ ...lint, turn: 1 }), turnEnd(0));
    hear(turnEnd(1));

    expect(out()).not.toContain('in parallel');
  });

  it('is drawn once: the turn’s count is forgotten when it ends', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolStarted(lint), turnEnd(0), turnEnd(0));

    expect(out().match(/in parallel/g)).toHaveLength(1);
  });

  it('is not drawn by a reader that only saw the completed items', () => {
    const { hear, out } = setup();

    hear(toolDone(build), toolDone(lint), turnEnd(0));

    expect(out()).not.toContain('in parallel');
  });

  it('is not drawn for a count the run’s end forgot', () => {
    const { hear, out } = setup();

    hear(toolStarted(build), toolStarted(lint), feedItems().done(), turnEnd(0));

    expect(out()).not.toContain('in parallel');
  });
});
