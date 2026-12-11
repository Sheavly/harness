import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it, vi } from 'vitest';
import { fakeSourcePort } from '@sheavly/ui-runtime/testing/source-port.fake';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { useFakeViewTimers, viewsWorld } from '../../testing/views-footer.fake.js';
import { withoutOwnEscapes } from '../../views/testing/draw-view.fake.js';
import { VIEW_IDLE_MS, VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { ViewPlacer } from '../../views/view-placer.service.js';

useFakeViewTimers();

const encode = (text: string) => new TextEncoder().encode(text);
const lines = (count: number) => Array.from({ length: count }, (_, at) => `line ${at}`);

/** A footer following a fake port, with one view whose log is bound to node `c1`. */
async function followed(params: { tail?: number; rows?: number; columns?: number } = {}) {
  const fake = fakeSourcePort();
  const world = viewsWorld({
    sources: fake.port,
    ...(params.rows && { rows: params.rows }),
    ...(params.columns && { columns: params.columns }),
  });
  const bind = (key: string, node: string) =>
    world.put({
      key,
      root: {
        type: 'log',
        title: 'Output',
        source: { kind: 'node-output', node },
        ...(params.tail && { tail: params.tail }),
      },
    });

  bind('main', 'c1');
  await world.advanceAsync(0);

  return { ...world, fake, bind };
}

/** A followed footer with `count` more views bound to nodes `n1`, `n2`, … on top of the one on `c1`. */
async function followedWithMore(count: number) {
  const world = await followed();

  for (let at = 1; at <= count; at += 1) world.bind(`k${String(at)}`, `n${String(at)}`);

  return world;
}

describe('the footer following the output of a bound log', () => {
  it('shows the lines as they come, while the views feed carries nothing more', async () => {
    const world = await followed();
    const emitted = vi.spyOn(world.feed, 'emit');

    world.fake.outputs[0]?.push(encode('compiling\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('compiling');

    world.fake.outputs[0]?.push(encode('tests pas'));
    world.fake.outputs[0]?.push(encode('sed\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);

    expect(world.footerText()).toContain('compiling');
    expect(world.footerText()).toContain('tests passed');
    expect(emitted).not.toHaveBeenCalled();
    expect(world.fake.outputs).toHaveLength(1);
  });

  it('says it is waiting before the first line, and does not write the view while it runs', async () => {
    const world = await followed();

    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('(waiting for output)');

    world.fake.outputs[0]?.push(encode('still going\n'));
    await world.advanceAsync(VIEW_IDLE_MS * 6);

    expect(world.history()).toEqual([]);
    expect(world.footerText()).toContain('still going');
  });

  it('writes it once its source has ended and it has been quiet, with the lines it gave', async () => {
    const world = await followed();

    world.fake.outputs[0]?.push(encode('done\n'));
    await world.advanceAsync(VIEW_IDLE_MS * 6);
    world.fake.outputs[0]?.end();
    // The source ending is seen first, so the quiet is counted from there.
    await world.advanceAsync(0);
    await world.advanceAsync(VIEW_IDLE_MS - VIEWS_REDRAW_MS * 2);
    expect(world.history()).toEqual([]);

    await world.advanceAsync(VIEWS_REDRAW_MS * 3);
    expect(world.history().join('\n')).toContain('done');
    expect(world.fake.outputs[0]?.released()).toBe(true);
  });

  it('writes the tail of the log, at most `tail` lines, whatever it was sent', async () => {
    const world = await followed({ tail: 5 });

    world.fake.outputs[0]?.push(encode(`${lines(300).join('\n')}\n`));
    world.fake.outputs[0]?.end();
    await world.advanceAsync(VIEW_IDLE_MS + VIEWS_REDRAW_MS * 3);

    const block = world.history().join('\n');

    expect(block).toContain('line 295');
    expect(block).toContain('line 299');
    expect(block).not.toContain('line 294');
  });

  it('writes a removed view with the lines it had and stops reading its node', async () => {
    const world = await followed();

    world.fake.outputs[0]?.push(encode('before removal\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.remove('main');
    await world.advanceAsync(VIEWS_REDRAW_MS);

    expect(world.history().join('\n')).toContain('before removal');
    expect(world.fake.outputs[0]?.released()).toBe(true);
  });

  it('writes the live ones when the run ends and stops reading when the footer closes', async () => {
    const world = await followed();

    world.bind('other', 'c2');
    world.fake.outputs[0]?.push(encode('first\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.footer.commitLive();
    await world.advanceAsync(0);

    expect(world.history().join('\n')).toContain('first');
    expect(world.fake.outputs.map((source) => source.released())).toEqual([true, true]);
  });

  it('closes every reading when the footer is closed', async () => {
    const world = await followed();

    world.bind('other', 'c2');
    await world.advanceAsync(0);
    world.footer.close();
    await world.advanceAsync(0);

    expect(world.fake.outputs.map((source) => source.released())).toEqual([true, true]);
  });

  it('keeps one reading, and the lines, when the screen crosses a width class', async () => {
    const world = await followed({ columns: 80 });

    world.fake.outputs[0]?.push(encode('kept across\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.resizeTo(130);
    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.resizeTo(50);
    await world.advanceAsync(VIEWS_REDRAW_MS);

    expect(world.fake.outputs).toHaveLength(1);
    expect(world.footerText()).toContain('kept across');
  });

  it('follows a view the footer has no room to draw, and writes it with its lines', async () => {
    const world = await followed();

    for (let at = 1; at <= 6; at += 1) world.bind(`k${String(at)}`, `n${String(at)}`);

    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.fake.outputs[6]?.push(encode('out of sight\n'));
    await world.advanceAsync(VIEWS_REDRAW_MS);

    expect(world.fake.outputs).toHaveLength(7);
    expect(world.footerText()).not.toContain('out of sight');

    world.remove('k6');
    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.history().join('\n')).toContain('out of sight');
  });

  it('follows at most the sources the runtime reads at once, and says the others cannot be', async () => {
    const world = await followedWithMore(16);

    await world.advanceAsync(VIEWS_REDRAW_MS);
    world.footer.commitLive();
    await world.advanceAsync(0);

    expect(world.fake.outputs).toHaveLength(16);
    expect(world.history().filter((row) => row.includes('not available'))).toEqual([
      expect.stringContaining('(live log: n16, not available: too many live logs)'),
    ]);
  });

  it('writes a log that never got a slot after the idle time, as not available, while the others stay held', async () => {
    const world = await followedWithMore(16);

    await world.advanceAsync(VIEW_IDLE_MS + VIEWS_REDRAW_MS * 3);

    expect(world.fake.outputs).toHaveLength(16);
    expect(world.history()).toEqual([
      expect.stringContaining('⬡ build'),
      expect.stringContaining('Output'),
      expect.stringContaining('(live log: n16, not available: too many live logs)'),
      '',
    ]);
  });

  it('opens a log that waited for a slot when another source ends, and holds it', async () => {
    const world = await followedWithMore(16);

    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.fake.outputs).toHaveLength(16);

    world.fake.outputs[0]?.end();
    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.fake.outputs).toHaveLength(17);

    world.fake.outputs[16]?.push(encode('got a slot\n'));
    await world.advanceAsync(VIEW_IDLE_MS * 3);
    expect(world.history().join('\n')).not.toContain('got a slot');

    world.remove('k16');
    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.history().join('\n')).toContain('got a slot');
    expect(world.history().join('\n')).not.toContain('n16, not available');
  });

  it('is held again when a later revision binds a source that is live, after it was counting its quiet', async () => {
    const world = await followed();
    const bindTo = (node: string, rev: number) =>
      world.put({
        key: 'main',
        rev,
        root: { type: 'log', title: 'Output', source: { kind: 'node-output', node } },
      });

    world.fake.outputs[0]?.end();
    await world.advanceAsync(0);
    await world.advanceAsync(VIEW_IDLE_MS - VIEWS_REDRAW_MS * 3);
    bindTo('c2', 2);
    await world.advanceAsync(VIEWS_REDRAW_MS);
    expect(world.fake.outputs).toHaveLength(2);

    await world.advanceAsync(VIEW_IDLE_MS * 3);
    expect(world.history()).toEqual([]);
  });

  it('is written after the idle time as before when it has no sources to follow', async () => {
    const world = viewsWorld();

    world.put({
      root: { type: 'log', title: 'Output', source: { kind: 'node-output', node: 'c1' } },
    });
    world.advance(VIEWS_REDRAW_MS);
    expect(world.footerText()).toContain('(live log: c1)');
    world.advance(VIEW_IDLE_MS);
    expect(world.history().join('\n')).toContain('(live log: c1)');
  });
});

describe('the footer following hostile or fast output', () => {
  it('draws no control character and no row wider than the screen', async () => {
    const world = await followed({ columns: 40 });
    const hostile = `a\u001b]0;pwn\u0007b\u001b[2Jc\u202Ed\u200Be\u0000f\n${'x'.repeat(5_000_000)}\n`;

    world.fake.outputs[0]?.push(encode(hostile));
    await world.advanceAsync(VIEWS_REDRAW_MS);

    const raw = withoutOwnEscapes(world.footerRaw());

    expect(strayControls(raw)).toEqual([]);
    expect(raw).not.toContain('pwn\u0007');
    const widest = Math.max(
      ...world
        .footerText()
        .split('\n')
        .map((row) => visibleWidth(row)),
    );

    expect(widest).toBeLessThanOrEqual(40);
  });

  /** Many small chunks in each interval, each read on a turn of its own, as a fast command writes. */
  async function floodWindows(params: {
    world: Awaited<ReturnType<typeof followed>>;
    windows: number;
  }) {
    const { world, windows } = params;
    const chunksPerWindow = 50;

    for (let at = 0; at < windows * chunksPerWindow; at += 1) {
      world.fake.outputs[0]?.push(encode(`line ${String(at)}\n`));
      await world.advanceAsync(VIEWS_REDRAW_MS / chunksPerWindow);
    }
  }

  it('redraws at most once for each interval however many chunks arrive in it', async () => {
    const world = await followed();
    const before = world.redraws();

    await floodWindows({ world, windows: 10 });

    expect(world.redraws() - before).toBeLessThanOrEqual(11);
    expect(world.footerText()).toContain('line 499');
  });

  it('asks the placer to look at its holds once for each interval with sixteen sources busy', async () => {
    const world = await followed();
    const refresh = vi.spyOn(ViewPlacer.prototype, 'refreshHolds');

    for (let at = 1; at < 16; at += 1) world.bind(`k${String(at)}`, `n${String(at)}`);

    await world.advanceAsync(VIEWS_REDRAW_MS);
    refresh.mockClear();

    for (let at = 0; at < 100; at += 1) {
      for (const source of world.fake.outputs) source.push(encode(`line ${String(at)}\n`));

      await world.advanceAsync(VIEWS_REDRAW_MS / 50);
    }

    // 100 turns of 16 sources made 2 intervals: the holds are read when the timer fires, a few times each.
    expect(refresh.mock.calls.length).toBeLessThanOrEqual(12);
    refresh.mockRestore();
  });
});
