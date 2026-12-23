import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';

const declared = {
  name: 'tests',
  ui: { views: ['tests.run'], surfaces: ['transcript', 'panel'] },
  actions: ['rerun-failed'],
  nodes: ['n-own'],
} as const;

const other = {
  name: 'other',
  ui: { views: ['other.board'], surfaces: ['panel'] },
  nodes: ['n-other'],
} as const;

const body = ui.text({ content: 'hello' });

/** The issues of the refusal of `put`, as `<path>:<code>`, and nothing written. */
async function refused(params: {
  put: Record<string, unknown>;
  world?: Awaited<ReturnType<typeof uiWorld>>;
}) {
  const world = params.world ?? (await uiWorld({ extensions: [declared, other] }));
  const error = refusalOf(() =>
    world
      .ui('tests')
      .put({ key: 'run', surface: 'transcript', view: body, ...params.put } as never),
  );
  const written = await world.entries();

  return { error, issues: error.issues.map(({ path, code }) => `${path}:${code}`), written };
}

describe('a view held to the manifest', () => {
  it('refuses a view kind the manifest does not declare', async () => {
    const { error, issues, written } = await refused({ put: { kind: 'tests.other' } });

    expect(issues).toEqual(['kind:undeclared_view_kind']);
    expect(error.failure).toBe('undeclared');
    expect(written.map(({ type }) => type)).toEqual(['opened']);
  });

  it('refuses another extension’s declared kind: a kind is declared per extension', async () => {
    expect((await refused({ put: { kind: 'other.board' } })).issues).toEqual([
      'kind:undeclared_view_kind',
    ]);
  });

  it('refuses a surface the manifest does not declare', async () => {
    const { error, issues } = await refused({ put: { surface: 'status' } });

    expect(issues).toEqual(['surface:undeclared_surface']);
    expect(error.failure).toBe('undeclared');
  });

  it('refuses a view that names an action the extension does not serve', async () => {
    const { error, issues } = await refused({
      put: { view: ui.stack(ui.button({ id: 'go', label: 'Go', action: 'not-served' })) },
    });

    expect(issues).toEqual(['root.children.0.action:undeclared_action']);
    expect(error.failure).toBe('undeclared');
  });

  it('refuses another extension’s action: an action is the owner’s, never another’s', async () => {
    const world = await uiWorld({
      extensions: [declared, { ...other, actions: ['theirs'] }],
    });
    const { issues } = await refused({
      world,
      put: { view: ui.button({ id: 'go', label: 'Go', action: 'theirs' }) },
    });

    expect(issues).toEqual(['root.action:undeclared_action']);
  });

  it('accepts the declared action, in every place a component names one', async () => {
    const world = await uiWorld({ extensions: [declared] });

    world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      view: ui.stack(
        ui.button({ id: 'one', label: 'One', action: 'rerun-failed' }),
        ui.table({
          id: 't',
          columns: [{ key: 'a', label: 'A' }],
          rows: [
            {
              id: 'r1',
              cells: { a: 'x' },
              actions: [ui.button({ id: 'r1b', label: 'Row', action: 'rerun-failed' })],
            },
          ],
          paging: { next: { name: 'rerun-failed' } },
        }),
      ),
    });

    expect((await world.registry.snapshot()).views).toHaveLength(1);
  });

  it.each([
    [
      'a table’s paging action',
      ui.table({ id: 't', columns: [], rows: [], paging: { next: { name: 'nope' } } }),
      'root.paging.next',
    ],
    [
      'a form’s submit action',
      ui.form({ id: 'f', fields: [], submit: { label: 'Go', action: 'nope' } }),
      'root.submit.action',
    ],
    [
      'a form’s cancel action',
      ui.form({
        id: 'f',
        fields: [],
        submit: { label: 'Go', action: 'rerun-failed' },
        cancel: { label: 'No', action: 'nope' },
      }),
      'root.cancel.action',
    ],
    [
      'a choice’s action',
      ui.choice({ id: 'c', options: [{ value: 'a', label: 'A' }], action: 'nope' }),
      'root.action',
    ],
  ])('refuses %s that is not served', async (_label, view, path) => {
    expect((await refused({ put: { view } })).issues).toEqual([`${path}:undeclared_action`]);
  });

  it('refuses a danger button outside a confirm, and accepts it as a confirm’s child', async () => {
    const danger = ui.button({
      id: 'wipe',
      label: 'Wipe',
      action: 'rerun-failed',
      style: 'danger',
    });
    const outside = await refused({ put: { view: ui.stack(danger) } });

    expect(outside.issues).toEqual(['root.children.0:danger_without_confirm']);
    expect(outside.error.failure).toBe('invalid-view');

    const world = await uiWorld({ extensions: [declared] });

    world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      view: ui.confirm({
        id: 'sure',
        title: 'Sure?',
        message: 'This wipes it',
        confirmLabel: 'Wipe',
        tone: 'danger',
        child: danger,
      }),
    });

    expect((await world.registry.snapshot()).views).toHaveLength(1);
  });

  it('refuses a danger button in a section’s actions and a row’s actions', async () => {
    const danger = ui.button({
      id: 'wipe',
      label: 'Wipe',
      action: 'rerun-failed',
      style: 'danger',
    });

    expect(
      (await refused({ put: { view: ui.section({ title: 'S', actions: [danger] }) } })).issues,
    ).toEqual(['root.actions.0:danger_without_confirm']);

    const table = ui.table({
      id: 't',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: 'x' }, actions: [danger] }],
    });

    expect((await refused({ put: { view: table } })).issues).toEqual([
      'root.rows.r1.actions.0:danger_without_confirm',
    ]);
  });

  it('refuses an entries source on a node the extension does not own, and a node of another extension', async () => {
    const entriesOf = (node: string) =>
      ui.log({ id: 'l', source: { kind: 'node-entries', node: nodeIdSchema.parse(node) } });

    expect((await refused({ put: { view: entriesOf('n-other') } })).issues).toEqual([
      'root.source:source_not_owned',
    ]);
    expect((await refused({ put: { view: entriesOf('n-unknown') } })).issues).toEqual([
      'root.source:source_not_owned',
    ]);

    const world = await uiWorld({ extensions: [declared, other] });

    world.ui('tests').put({ key: 'run', surface: 'transcript', view: entriesOf('n-own') });

    expect((await world.registry.snapshot()).views).toHaveLength(1);
  });

  it('accepts a node-output source on any node: the data is served to every reader already', async () => {
    const world = await uiWorld({ extensions: [declared] });

    world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      view: ui.log({
        id: 'l',
        source: { kind: 'node-output', node: nodeIdSchema.parse('n-other') },
      }),
    });

    expect((await world.registry.snapshot()).views).toHaveLength(1);
  });

  it('refuses a frames source whose stream is not declared, and one that is declared on a log, which binds nodes only', async () => {
    const frames = (stream: string) => ({
      type: 'log',
      id: 'l',
      source: { kind: 'frames', stream },
    });

    expect((await refused({ put: { view: frames('tests.page') } })).issues).toEqual([
      'root.source:undeclared_stream',
    ]);

    const world = await uiWorld({
      extensions: [{ ...declared, ui: { ...declared.ui, streams: ['tests.page'] } }],
    });
    const error = refusalOf(() =>
      world
        .ui('tests')
        .put({ key: 'run', surface: 'transcript', view: frames('tests.page') as never }),
    );

    expect(error.failure).toBe('invalid-view');
    expect(error.issues.map(({ code }) => code)).toEqual(['invalid_type']);
  });

  it('refuses a proposed component the extension did not opt into', async () => {
    const media = { type: 'media', id: 'm' };

    const { error, issues, written } = await refused({
      put: { view: ui.stack(media) },
    });

    expect(issues).toEqual(['root.children.0:proposed_not_opted_in']);
    expect(error.failure).toBe('undeclared');
    expect(written.map(({ type }) => type)).toEqual(['opened']);
  });

  describe('a media component', () => {
    const media = (extra: Record<string, unknown> = {}) => ({
      type: 'media',
      id: 'page',
      alt: 'Live page',
      source: { kind: 'frames', stream: 'tests.page' },
      aspect: { w: 1280, h: 800 },
      ...extra,
    });
    const manifest = (extra: Record<string, unknown>) => ({
      ...declared,
      ui: { ...declared.ui, ...extra },
    });
    const putMedia = async (params: { manifestUi: Record<string, unknown>; view: unknown }) => {
      const world = await uiWorld({ extensions: [manifest(params.manifestUi)] });

      return refused({ world, put: { view: ui.stack(params.view as never) } });
    };

    it('is refused, complete as it is, while the manifest does not opt into media', async () => {
      const { issues } = await putMedia({ manifestUi: { streams: ['tests.page'] }, view: media() });

      expect(issues).toEqual(['root.children.0:proposed_not_opted_in']);
    });

    it('is accepted once the extension opted in and declared its stream', async () => {
      const world = await uiWorld({
        extensions: [manifest({ streams: ['tests.page'], proposed: ['media'] })],
      });
      const input = { action: { name: 'rerun-failed' }, events: ['pointer', 'key'], maxRate: 30 };

      world
        .ui('tests')
        .put({ key: 'run', surface: 'transcript', view: ui.stack(media({ input })) });

      expect((await world.registry.snapshot()).views).toHaveLength(1);
    });

    it('is refused when its stream is not declared', async () => {
      const { issues } = await putMedia({ manifestUi: { proposed: ['media'] }, view: media() });

      expect(issues).toEqual(['root.children.0.source:undeclared_stream']);
    });

    it('is refused when its input names an action the extension does not serve', async () => {
      const input = { action: { name: 'not-served' }, events: ['pointer'] };
      const { issues } = await putMedia({
        manifestUi: { streams: ['tests.page'], proposed: ['media'] },
        view: media({ input }),
      });

      expect(issues).toEqual(['root.children.0.input.action:undeclared_action']);
    });
  });

  it('does not take an action’s static payload for a component', async () => {
    const world = await uiWorld({ extensions: [declared] });

    world.ui('tests').put({
      key: 'run',
      surface: 'transcript',
      view: ui.button({
        id: 'go',
        label: 'Go',
        action: {
          name: 'rerun-failed',
          payload: { type: 'media', source: { kind: 'frames', stream: 'x.y' } },
        },
      }),
    });

    expect((await world.registry.snapshot()).views).toHaveLength(1);
  });
});

describe('what the surface asks of a view', () => {
  it('needs a title on a panel and a notification', async () => {
    expect((await refused({ put: { surface: 'panel' } })).issues).toEqual([
      'title:surface_constraint',
    ]);
  });

  it('refuses a ttl on a view that is not a notification', async () => {
    expect((await refused({ put: { ttl: 5_000 } })).issues).toEqual(['ttl:surface_constraint']);
  });

  it.each([999, 60_001, 1.5])(
    'refuses a notification ttl of %s outside 1,000 to 60,000',
    async (ttl) => {
      const world = await uiWorld({
        extensions: [{ ...declared, ui: { ...declared.ui, surfaces: ['notification'] } }],
      });

      expect(
        refusalOf(() => world.ui('tests').notify({ title: 'Done', ttl })).issues.map(
          ({ path }) => path,
        ),
      ).toEqual(['ttl']);
    },
  );

  it('refuses a key that is not a view key, a title of two lines and a title over 120 characters', async () => {
    expect((await refused({ put: { key: 'Has Space' } })).issues).toEqual(['key:invalid_type']);
    expect((await refused({ put: { surface: 'panel', title: 'a\nb' } })).issues).toEqual([
      'title:invalid_type',
    ]);
    expect((await refused({ put: { surface: 'panel', title: 'a'.repeat(121) } })).issues).toEqual([
      'title:too_big',
    ]);
  });

  it('refuses a notification on a surface the manifest does not declare', async () => {
    const world = await uiWorld({ extensions: [declared] });

    expect(refusalOf(() => world.ui('tests').notify({ title: 'Done' })).issues).toEqual([
      { path: 'surface', code: 'undeclared_surface' },
    ]);
  });
});
