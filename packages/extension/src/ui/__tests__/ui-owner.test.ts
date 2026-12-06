import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { describe, expect, it } from 'vitest';
import { refusalOf, uiWorld } from '../../testing/ui-world.fake.js';
import type { UiPutParams } from '../ui.types.js';

const surfaces = ['transcript', 'panel'];
const first = { name: 'first', ui: { views: ['first.run'], surfaces } } as const;
const second = { name: 'second', ui: { views: ['second.run'], surfaces } } as const;
const body = (content: string) => ui.text({ id: 't', content });

/** Two extensions that each put their view `run`, and the handles they got. */
async function bothPut() {
  const world = await uiWorld({ extensions: [first, second] });
  const mine = world.ui('first').put({ key: 'run', surface: 'transcript', view: body('one') });
  const theirs = world.ui('second').put({ key: 'run', surface: 'transcript', view: body('two') });

  return { world, mine, theirs };
}

describe('the owner of a view', () => {
  it('is the extension’s own name: a field that names another owner is refused, loudly', async () => {
    const world = await uiWorld({ extensions: [first] });
    const secret = 'secret-9f8e7d';
    const spoofs: [string, Record<string, unknown>][] = [
      ['owner', { owner: { by: 'harness' } }],
      ['extension', { extension: 'second' }],
      ['rev', { rev: 99 }],
      ['constructor', { constructor: secret }],
      ['a typo', { titel: secret }],
    ];

    for (const [name, spoof] of spoofs) {
      const error = refusalOf(() =>
        world.ui('first').put({
          key: 'run',
          surface: 'transcript',
          view: body('hi'),
          ...spoof,
        } as never),
      );

      expect(error.failure, name).toBe('invalid-view');
      expect(error.issues, name).toEqual([{ path: Object.keys(spoof)[0], code: 'invalid_type' }]);
      expect(`${error.message}${JSON.stringify(error.issues)}`).not.toContain(secret);
    }

    expect((await world.entries()).map(({ type }) => type)).toEqual(['opened']);
  });

  it('refuses a __proto__ key and a 10,000-character key at root, never naming them', async () => {
    const world = await uiWorld({ extensions: [first] });
    const long = 'k'.repeat(10_000);
    const base: UiPutParams = { key: 'run', surface: 'transcript', view: body('x') };
    // Computed keys make own properties, as JSON.parse does; a variable is not checked for extras.
    const withProto = { ...base, ['__proto__']: { owner: 1 } };
    const withLongKey = { ...base, [long]: 'secret-9f8e7d' };

    expect(refusalOf(() => world.ui('first').put(withProto)).issues).toEqual([
      { path: 'root', code: 'invalid_type' },
    ]);
    expect(refusalOf(() => world.ui('first').put(withLongKey)).issues).toEqual([
      { path: 'root', code: 'invalid_type' },
    ]);
  });

  it('refuses a field notify does not take', async () => {
    const world = await uiWorld({
      extensions: [{ ...first, ui: { ...first.ui, surfaces: [...surfaces, 'notification'] } }],
    });
    const error = refusalOf(() =>
      world.ui('first').notify({ title: 'x', owner: { by: 'harness' } } as never),
    );

    expect(error.issues).toEqual([{ path: 'owner', code: 'invalid_type' }]);
  });

  it('is never the harness, for an extension that is named harness', async () => {
    const world = await uiWorld({
      extensions: [{ name: 'harness', ui: { views: ['harness.run'], surfaces } }],
    });

    world.ui('harness').put({ key: 'run', surface: 'transcript', view: body('hi') });

    const [, put] = await world.entries();

    expect(put).toMatchObject({ owner: { by: 'extension', extension: 'harness' } });
  });

  it('keeps two extensions’ views of one key apart, each under its own owner', async () => {
    const { world } = await bothPut();
    const { views } = await world.registry.snapshot();

    expect(views.map(({ owner, key }) => `${JSON.stringify(owner)}/${key}`)).toEqual([
      '{"by":"extension","extension":"first"}/run',
      '{"by":"extension","extension":"second"}/run',
    ]);
  });

  it('cannot be closed, patched or replaced by another extension’s handle or context', async () => {
    const { world, mine, theirs } = await bothPut();

    mine.close();

    // The other's view is untouched: it is a different owner's, so the first one's close missed it.
    expect((await world.registry.snapshot()).views.map(({ owner }) => owner)).toEqual([
      { by: 'extension', extension: 'second' },
    ]);

    theirs.replace('t', body('still two'));

    expect(JSON.stringify((await world.registry.snapshot()).views[0]?.root)).toContain('still two');
  });

  it('is not a view another extension can reach by putting the same key: it makes its own', async () => {
    const { world } = await bothPut();
    const entries = await world.entries();
    const puts = entries.filter(({ type }) => type === 'view_put');

    // Both are first puts (rev 1), not the second replacing the first.
    expect(puts.map((entry) => 'rev' in entry && entry.rev)).toEqual([1, 1]);
  });

  it('may not bind another extension’s node entries, and may bind its own', async () => {
    const world = await uiWorld({
      extensions: [
        { ...first, nodes: ['n-first'] },
        { ...second, nodes: ['n-second'] },
      ],
    });
    const entriesOf = (node: string) =>
      ui.log({ id: 'l', source: { kind: 'node-entries', node: nodeIdSchema.parse(node) } });

    world.ui('first').put({ key: 'own', surface: 'transcript', view: entriesOf('n-first') });

    expect(() =>
      world.ui('first').put({ key: 'theirs', surface: 'transcript', view: entriesOf('n-second') }),
    ).toThrow(/source_not_owned/);
  });
});
