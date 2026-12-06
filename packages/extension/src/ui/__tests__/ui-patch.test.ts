import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';

const tests = {
  name: 'tests',
  ui: { views: ['tests.run'], surfaces: ['transcript'] },
  actions: ['rerun-failed'],
} as const;

const view = () =>
  ui.stack(
    { id: 'root' },
    ui.text({ id: 'note', content: 'hello' }),
    ui.log({ id: 'out', lines: [{ text: 'first' }] }),
    ui.table({
      id: 'results',
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ id: 'r1', cells: { name: 'one' } }],
    }),
  );

async function started() {
  const world = await uiWorld({ extensions: [tests] });
  const handle = world.ui('tests').put({ key: 'run', surface: 'transcript', view: view() });

  return { world, handle };
}

/** The `<path>:<code>` of each issue of the refusal of `call`. */
const issuesOf = (call: () => unknown) =>
  refusalOf(call).issues.map(({ path, code }) => `${path}:${code}`);

const danger = ui.button({ id: 'wipe', label: 'Wipe', action: 'rerun-failed', style: 'danger' });

describe('a change held to the manifest like a view', () => {
  it('refuses a replacement that names an action the extension does not serve, and keeps the view', async () => {
    const { world, handle } = await started();
    const before = (await world.registry.snapshot()).views[0]?.rev;

    expect(
      issuesOf(() => handle.replace('note', ui.button({ id: 'go', label: 'Go', action: 'nope' }))),
    ).toEqual(['with.action:undeclared_action']);
    expect((await world.registry.snapshot()).views[0]?.rev).toBe(before);
  });

  it('refuses a replacement that is a danger button, unless it brings its own confirm', async () => {
    const { handle, world } = await started();

    expect(issuesOf(() => handle.replace('note', danger))).toEqual(['with:danger_without_confirm']);

    handle.replace(
      'note',
      ui.confirm({
        id: 'sure',
        title: 'Sure?',
        message: 'Wipe it',
        confirmLabel: 'Wipe',
        tone: 'danger',
        child: danger,
      }),
    );

    expect(JSON.stringify((await world.registry.snapshot()).views[0]?.root)).toContain('"sure"');
  });

  it('refuses appended components that name an action it does not serve, at the item', async () => {
    const { handle } = await started();

    expect(
      issuesOf(() =>
        handle.append('root', [
          ui.text({ content: 'ok' }),
          ui.button({ id: 'go', label: 'Go', action: 'nope' }),
        ]),
      ),
    ).toEqual(['items.1.action:undeclared_action']);
  });

  it('refuses appended table rows whose buttons name an action it does not serve', async () => {
    const { handle } = await started();
    const row = {
      id: 'r2',
      cells: { name: 'two' },
      actions: [ui.button({ id: 'r2b', label: 'Go', action: 'nope' })],
    };

    expect(issuesOf(() => handle.append('results', [row]))).toEqual([
      'items.0.actions.0.action:undeclared_action',
    ]);
    expect(
      issuesOf(() => handle.append('results', [{ ...row, actions: [{ ...danger, id: 'd' }] }])),
    ).toEqual(['items.0.actions.0:danger_without_confirm']);
  });

  it('normalises appended raw log lines as a log does: runs, no escape', async () => {
    const { handle, world } = await started();

    handle.append('out', [{ text: '\u001b[31mred\u001b[0m\nsecond', tone: 'danger' }]);

    const root = JSON.stringify((await world.registry.snapshot()).views[0]?.root);

    expect(root).not.toContain('\u001b');
    expect(root).toContain('"second"');
  });

  it('refuses a malformed id, items that are not a list, an empty list and a list over 200', async () => {
    const { handle } = await started();

    expect(issuesOf(() => handle.remove('Not An Id'))).toEqual(['id:invalid_type']);
    expect(issuesOf(() => handle.append('root', 'x' as never))).toEqual(['items:invalid_type']);
    expect(issuesOf(() => handle.append('root', []))).toEqual(['items:invalid_type']);
    expect(
      issuesOf(() =>
        handle.append(
          'root',
          Array.from({ length: 201 }, () => ({ text: 'x' })),
        ),
      ),
    ).toEqual(['items:too_big']);
  });

  it('refuses items of mixed shapes, and items that are not objects', async () => {
    const { handle } = await started();

    expect(
      issuesOf(() => handle.append('root', [ui.text({ content: 'a' }), { id: 'r', cells: {} }])),
    ).toEqual(['items:invalid_type']);
    expect(issuesOf(() => handle.append('root', ['a', 1] as never))).toEqual([
      'items:invalid_type',
    ]);
  });

  it('surfaces the registry’s refusals as codes: an id that is not there, a container that cannot take it', async () => {
    const { handle } = await started();

    expect(refusalOf(() => handle.remove('missing')).issues.map(({ code }) => code)).toEqual([
      'unknown_id',
    ]);
    expect(refusalOf(() => handle.append('note', [ui.text({ content: 'x' })])).failure).toBe(
      'invalid-view',
    );
  });

  it('refuses a change to a view that was closed: unknown_view, nothing written', async () => {
    const { handle, world } = await started();

    handle.close();

    const error = refusalOf(() =>
      handle.replace('note', ui.text({ id: 'note', content: 'again' })),
    );

    expect(error.issues.map(({ code }) => code)).toEqual(['unknown_view']);
    expect((await world.entries()).map(({ type }) => type)).toEqual([
      'opened',
      'view_put',
      'view_removed',
    ]);
  });
});

describe('a tree that grows past the view bounds when it is normalised', () => {
  /** 300 raw lines of 500 characters: small enough authored, over 48 KiB as runs. */
  const big = () =>
    ui.stack(
      ui.text({ content: 'x' }),
      ui.log({ id: 'big', lines: Array.from({ length: 300 }, () => ({ text: 'y'.repeat(500) })) }),
    );

  /** One raw line that is 600 lines once split: the log, not the view, breaks its own bound. */
  const expanding = () =>
    ui.stack(
      ui.text({ content: 'x' }),
      ui.log({ id: 'wide', lines: [{ text: 'a\n'.repeat(600) }] }),
    );

  it('is refused as too big at the view, and nothing is written', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'run', surface: 'transcript', view: big() }),
    );

    expect(error.issues).toEqual([{ path: 'root', code: 'too_big' }]);
    expect(error.failure).toBe('invalid-view');
    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
    expect((await world.registry.snapshot()).views).toEqual([]);
  });

  it('is refused at the AUTHORED component that expanded, never a path inside the expansion', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusalOf(() =>
      world.ui('tests').put({ key: 'run', surface: 'transcript', view: expanding() }),
    );

    expect(error.issues).toEqual([{ path: 'root.children.1', code: 'too_big' }]);
    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });

  it('is refused as a replacement too, at the replacement’s own path, leaving the view', async () => {
    const { handle, world } = await started();
    const before = (await world.registry.snapshot()).views[0]?.rev;

    expect(refusalOf(() => handle.replace('note', big())).issues).toEqual([
      { path: 'with', code: 'too_big' },
    ]);
    expect(refusalOf(() => handle.replace('note', expanding())).issues).toEqual([
      { path: 'with.children.1', code: 'too_big' },
    ]);
    expect((await world.registry.snapshot()).views[0]?.rev).toBe(before);
  });
});
