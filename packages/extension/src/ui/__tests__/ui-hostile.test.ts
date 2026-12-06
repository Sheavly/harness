import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';

const tests = {
  name: 'tests',
  ui: { views: ['tests.run'], surfaces: ['transcript', 'panel', 'notification'] },
  actions: ['rerun-failed'],
  nodes: ['n-own'],
} as const;

const SECRET = 'SECRET_TOKEN_9f8e7d';
const secret = 'secret-9f8e7d';

type World = Awaited<ReturnType<typeof uiWorld>>;

/** The refusal of putting `view` as the transcript view `run` of the extension `tests`. */
function refusedView(params: { world: World; view: unknown }) {
  return refusalOf(() =>
    params.world.ui('tests').put({ key: 'run', surface: 'transcript', view: params.view as never }),
  );
}

/** The handle of a view `run` that holds a stack `root` with a text `t` in it. */
async function startedHandle() {
  const world = await uiWorld({ extensions: [tests] });

  return world.ui('tests').put({
    key: 'run',
    surface: 'transcript',
    view: ui.stack({ id: 'root' }, ui.text({ id: 't', content: 'x' })),
  });
}

/** A stack nested `depth` levels deep, built without recursion. */
function deepStack(depth: number): unknown {
  let node: unknown = { type: 'text', content: 'leaf' };

  for (let level = 0; level < depth; level += 1) node = { type: 'stack', children: [node] };

  return node;
}

/** An array nested `depth` levels deep, built without recursion. */
function deepArray(depth: number): unknown {
  let node: unknown = [];

  for (let level = 0; level < depth; level += 1) node = [node];

  return node;
}

describe('hostile authored input is refused, never thrown', () => {
  it.each([2_000, 20_000, 100_000])('a tree %i levels deep', async (depth) => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusedView({ world, view: deepStack(depth) });

    expect(error.failure).toBe('invalid-view');
    expect(error.issues.length).toBeGreaterThan(0);
    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });

  it.each([2_000, 20_000, 100_000])('an action payload %i levels deep', async (depth) => {
    const world = await uiWorld({ extensions: [tests] });
    const view = ui.button({
      id: 'go',
      label: 'Go',
      action: { name: 'rerun-failed', payload: deepArray(depth) as never },
    });
    const error = refusedView({ world, view });

    expect(error.failure).toBe('invalid-view');
    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });

  it.each([2_000, 20_000, 100_000])(
    'a replacement and appended items %i levels deep',
    async (depth) => {
      const handle = await startedHandle();

      expect(refusalOf(() => handle.replace('t', deepStack(depth) as never)).failure).toBe(
        'invalid-view',
      );
      expect(refusalOf(() => handle.append('root', [deepStack(depth)])).failure).toBe(
        'invalid-view',
      );
      expect(refusalOf(() => handle.append('root', deepArray(depth) as never)).failure).toBe(
        'invalid-view',
      );
    },
  );

  it('a huge flat array, a huge string and a huge object', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const put = (view: unknown) => refusedView({ world, view });

    expect(
      put({ type: 'stack', children: Array.from({ length: 600_000 }, () => ({ type: 'divider' })) })
        .failure,
    ).toBe('invalid-view');
    expect(put(ui.text({ content: 'x'.repeat(5_000_000) })).issues).toEqual([
      { path: 'root', code: 'too_big' },
    ]);
    expect(
      put(
        Object.fromEntries(Array.from({ length: 200_000 }, (_, index) => [`k${String(index)}`, 1])),
      ).failure,
    ).toBe('invalid-view');
  });

  it('an own __proto__ key, which JSON.parse makes and a spread would drop', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const view: unknown = JSON.parse('{"type":"text","content":"x","__proto__":{"polluted":true}}');
    const error = refusedView({ world, view });

    expect(error.issues).toEqual([{ path: 'root', code: 'invalid_type' }]);
    const fresh: Record<string, unknown> = {};

    expect(fresh.polluted).toBeUndefined();
  });

  it('a cyclic value, a BigInt, and a getter or toJSON that throws', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const put = (view: unknown) => refusedView({ world, view });
    const cyclic: Record<string, unknown> = { type: 'stack', children: [] };

    cyclic.children = [cyclic];

    expect(put(cyclic).failure).toBe('invalid-view');
    expect(put({ type: 'text', content: 1n }).failure).toBe('invalid-view');
    expect(
      put({
        type: 'text',
        get content(): string {
          throw new Error(SECRET);
        },
      }).failure,
    ).toBe('invalid-view');
    expect(
      put({
        type: 'text',
        content: 'x',
        toJSON: () => {
          throw new Error(SECRET);
        },
      }).failure,
    ).toBe('invalid-view');
  });

  it('params that are not an object, and a missing view', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const context = world.ui('tests');

    expect(refusalOf(() => context.put(null as never)).issues).toEqual([
      { path: '', code: 'invalid_type' },
    ]);
    expect(refusalOf(() => context.put(undefined as never)).failure).toBe('invalid-view');
    expect(
      refusalOf(() => context.put({ key: 'run', surface: 'transcript' } as never)).failure,
    ).toBe('invalid-view');
    expect(refusalOf(() => context.notify(null as never)).failure).toBe('invalid-view');
  });
});

describe('an error holds paths and codes, never a value the author wrote', () => {
  /** Everything an error can show a reader: its message, name, issues, stack and cause. */
  const shown = (error: Error) =>
    [
      error.message,
      error.name,
      JSON.stringify(error),
      String(error.stack),
      String(error.cause),
    ].join('\n');

  const secretViews: [string, Record<string, unknown>][] = [
    ['a key', { key: SECRET }],
    ['a kind', { kind: `tests.${SECRET}` }],
    ['a surface', { surface: SECRET }],
    ['a title', { surface: 'panel', title: `${SECRET}\n${SECRET}` }],
    ['a ttl', { ttl: SECRET }],
    ['an anchor', { anchor: { node: SECRET } }],
    [
      'a label with an undeclared action',
      { view: ui.button({ id: 'go', label: SECRET, action: secret }) },
    ],
    ['an action name', { view: ui.button({ id: 'go', label: 'Go', action: SECRET }) }],
    [
      'a payload',
      { view: ui.button({ id: 'go', label: 'Go', action: { name: secret, payload: { SECRET } } }) },
    ],
    [
      'content with an unknown component',
      { view: ui.stack({ type: 'nope', content: SECRET } as never) },
    ],
    [
      'content with an unknown field',
      { view: { type: 'text', content: SECRET, [SECRET]: SECRET } },
    ],
    [
      'a cell key',
      {
        view: ui.table({ id: 't', columns: [], rows: [{ id: 'r', cells: { [SECRET]: SECRET } }] }),
      },
    ],
    [
      'a stream',
      { view: { type: 'log', id: 'l', source: { kind: 'frames', stream: `tests.${secret}` } } },
    ],
    [
      'a source node',
      { view: { type: 'log', id: 'l', source: { kind: 'node-entries', node: SECRET } } },
    ],
    ['a raw log line', { view: ui.log({ lines: [{ text: SECRET, tone: SECRET as never }] }) }],
    [
      'a getter that throws',
      {
        view: {
          type: 'text',
          get content(): string {
            throw new Error(SECRET);
          },
        },
      },
    ],
  ];

  it.each(secretViews)('for %s in a put', async (_label, put) => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusalOf(() =>
      world.ui('tests').put({
        key: 'run',
        surface: 'transcript',
        view: ui.text({ content: 'ok' }),
        ...put,
      } as never),
    );

    expect(shown(error)).not.toContain(SECRET);
    expect(shown(error)).not.toContain(secret);
    expect(error.issues.length).toBeGreaterThan(0);
  });

  it('for a secret in a patch: an id, a replacement, appended items and rows', async () => {
    const handle = await startedHandle();
    const calls = [
      () => handle.remove(SECRET),
      () => handle.replace(secret, ui.button({ id: 'go', label: SECRET, action: secret })),
      () => handle.replace('t', ui.button({ id: 'go', label: SECRET, action: secret })),
      () => handle.append('root', [ui.button({ id: 'go', label: SECRET, action: secret })]),
      () =>
        handle.append('root', [
          { id: 'r', cells: { [SECRET]: SECRET }, actions: [{ type: 'x', SECRET }] },
        ]),
      () => handle.append('root', [{ text: SECRET, extra: SECRET }]),
      () => handle.append(SECRET, [{ text: SECRET }]),
    ];

    for (const call of calls) {
      const error = refusalOf(call);

      expect(shown(error)).not.toContain(SECRET);
      expect(shown(error)).not.toContain(secret);
    }
  });

  it('for a secret in a notification', async () => {
    const world = await uiWorld({ extensions: [tests] });

    // A title is text the author may show, so a valid one is accepted; a refusal never repeats it.
    for (const notice of [
      { title: SECRET, body: 1 },
      { title: SECRET, tone: SECRET },
      { title: 'x', ttl: SECRET },
    ]) {
      const error = refusalOf(() => world.ui('tests').notify(notice as never));

      expect(shown(error)).not.toContain(SECRET);
    }
  });

  it('never has a path that is anything but ids, field names, indexes and dots', async () => {
    const world = await uiWorld({ extensions: [tests] });
    const error = refusalOf(() =>
      world.ui('tests').put({
        key: 'run',
        surface: 'transcript',
        view: ui.table({ id: 't', columns: [], rows: [{ id: SECRET, cells: { [SECRET]: 'x' } }] }),
      }),
    );

    for (const { path } of error.issues) expect(path).toMatch(/^[A-Za-z0-9_.-]*$/);
  });
});
