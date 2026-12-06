import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { applyViewEntry, emptyViews } from '@sheavly/protocol/views/views.utils';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { uiWorld } from '../../testing/ui-world.fake.js';

const tests = {
  name: 'tests',
  ui: {
    views: ['tests.run'],
    surfaces: ['transcript', 'status', 'panel', 'notification'],
  },
  actions: ['rerun-failed'],
} as const;

const run = (done: number) =>
  ui.stack(
    { id: 'root' },
    ui.progress({ id: 'bar', value: { done, total: 10 }, state: 'running' }),
    ui.log({ id: 'out', lines: [{ text: '\u001b[31mfailed\u001b[0m' }], ansi: 'sgr' }),
    ui.button({ id: 'rerun', label: 'Rerun', action: 'rerun-failed' }),
  );

describe('context.ui from public exports', () => {
  it('puts, patches and closes a view, and the channel holds wire shapes only', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const handle = world.ui('tests').put({
      key: 'run',
      kind: 'tests.run',
      surface: 'transcript',
      view: run(1),
    });

    handle.replace(
      'bar',
      ui.progress({ id: 'bar', value: { done: 5, total: 10 }, state: 'running' }),
    );
    handle.append('out', [{ text: 'next line' }]);
    handle.remove('rerun');
    handle.close();

    const entries = await world.entries();

    expect(entries.map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
      'view_patch',
      'view_removed',
    ]);

    // Every entry validates as the channel's own entry, and folding them leaves no view.
    let views = emptyViews();

    for (const entry of entries) {
      expect(viewsChannelEntrySchema.safeParse(entry).success).toBe(true);

      const folded = applyViewEntry({ views, entry });

      if (!folded.ok) throw new Error('an entry the host wrote does not fold');

      views = folded.views;
    }

    expect(views.views).toEqual([]);
    expect(entries[1]).toMatchObject({
      owner: { by: 'extension', extension: 'tests' },
      key: 'run',
      kind: 'tests.run',
      surface: 'transcript',
    });
  });

  it('writes the normalised tree: raw log lines are runs, never an escape', async () => {
    const world = await uiWorld({ extensions: [tests] });

    world.ui('tests').put({ key: 'run', surface: 'transcript', view: run(1) });

    const [, put] = await world.entries();

    expect(JSON.stringify(put)).not.toContain('\u001b');
    expect(put).toMatchObject({
      root: {
        children: [
          {},
          { type: 'log', lines: [{ text: [{ text: 'failed', tone: 'danger' }] }] },
          {},
        ],
      },
    });
    expect(JSON.stringify(put)).not.toContain('"ansi"');
  });

  it('merges a patch into the view as a reader folds it', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const handle = world.ui('tests').put({ key: 'run', surface: 'transcript', view: run(1) });

    handle.replace(
      'bar',
      ui.progress({ id: 'bar', value: { done: 7, total: 10 }, state: 'running' }),
    );
    handle.append('out', [{ text: 'a' }, { text: 'b' }]);

    const snapshot = await world.registry.snapshot();
    const [view] = snapshot.views;

    expect(view).toMatchObject({ key: 'run', owner: { by: 'extension', extension: 'tests' } });
    expect(JSON.stringify(view?.root)).toContain('"done":7');
    expect(JSON.stringify(view?.root)).toContain('"b"');
  });

  it('replaces the whole view with the handle’s put, keeping its header', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const handle = world.ui('tests').put({
      key: 'run',
      kind: 'tests.run',
      surface: 'panel',
      title: 'Tests',
      view: run(1),
    });

    handle.put(run(9));

    const [view] = (await world.registry.snapshot()).views;

    expect(view).toMatchObject({ kind: 'tests.run', surface: 'panel', title: 'Tests', rev: 2 });
    expect(JSON.stringify(view?.root)).toContain('"done":9');
  });

  it('appends rows to a table and takes a row out', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const handle = world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      view: ui.table({
        id: 'results',
        columns: [{ key: 'name', label: 'Name' }],
        rows: [{ id: 'r1', cells: { name: 'one' } }],
      }),
    });

    handle.append('results', [{ id: 'r2', cells: { name: 'two' } }]);
    handle.remove('r1');

    const [view] = (await world.registry.snapshot()).views;

    expect(JSON.stringify(view?.root)).toContain('"r2"');
    expect(JSON.stringify(view?.root)).not.toContain('"r1"');
  });

  it('shows a notification that expires, put on the notification surface by notify', async () => {
    const world = await uiWorld({ extensions: [tests] });

    world.ui('tests').notify({ title: 'Done', body: 'All green', tone: 'success', ttl: 5_000 });

    const [, put] = await world.entries();

    expect(put).toMatchObject({
      type: 'view_put',
      surface: 'notification',
      title: 'Done',
      ttl: 5_000,
      owner: { by: 'extension', extension: 'tests' },
      root: { type: 'text', content: 'All green', tone: 'success' },
    });

    world.clock.advance(5_000);

    expect((await world.registry.snapshot()).views).toEqual([]);
  });

  it('gives each notification its own key', async () => {
    const world = await uiWorld({ extensions: [tests] });

    world.ui('tests').notify({ title: 'One' });
    world.ui('tests').notify({ title: 'Two' });

    expect((await world.registry.snapshot()).views.map(({ key }) => key)).toEqual([
      'notify-1',
      'notify-2',
    ]);
  });
});
