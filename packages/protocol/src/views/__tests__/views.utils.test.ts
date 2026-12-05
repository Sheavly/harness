import { describe, expect, it } from 'vitest';
import { viewsChannelEntrySchema, viewsSnapshotSchema } from '../views-channel.validator.js';
import { MAX_CHANNEL_ENTRY_CHARS } from '../../channel/channel.constants.js';
import {
  MAX_VIEW_DATA_BYTES,
  MAX_VIEWS_PER_CONVERSATION,
  VIEW_PUT_MARGIN_CHARS,
} from '../views.constants.js';
import type { ViewFold, ViewsChannelEntry, ViewsState } from '../views.types.js';
import {
  applyViewEntry,
  emptyViews,
  fitsViewPutAdmission,
  isDataWithinBounds,
  viewPutEntryChars,
  viewsSnapshotOf,
} from '../views.utils.js';
import {
  nestedStack,
  patch,
  put,
  rawPatch,
  removed,
  stamp,
  texts,
} from '../testing/views-fixtures.fake.js';

/** The state a fold must give: fails the test, with the refusal, when it was refused. */
function folded(views: ViewsState, entry: ViewsChannelEntry): ViewsState {
  const result = applyViewEntry({ views, entry });

  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result.refusal)}`);

  return result.views;
}

function refusalOf(result: ViewFold) {
  if (result.ok) throw new Error('was applied');

  return result.refusal;
}

const first = () => folded(emptyViews(), put());

describe('a put', () => {
  it('adds a view with its header, revision and the order of its first put as placedAt', () => {
    const [view] = first().views;

    expect(view).toMatchObject({
      owner: { by: 'extension', extension: 'build' },
      key: 'main',
      surface: 'transcript',
      rev: 1,
      placedAt: 10,
    });
    expect(view?.root.type).toBe('stack');
  });

  it('replaces the view with a higher revision and keeps the first placedAt', () => {
    const next = folded(
      first(),
      put({ rev: 5, order: 99, surface: 'status', root: { type: 'text', content: 'new' } }),
    );

    expect(next.views).toHaveLength(1);
    expect(next.views[0]).toMatchObject({ rev: 5, placedAt: 10, surface: 'status' });
    expect(next.views[0]?.root).toEqual({ type: 'text', content: 'new' });
  });

  it('drops fields the new put does not have', () => {
    const titled = folded(emptyViews(), put({ surface: 'panel', title: 'Build' }));
    const next = folded(titled, put({ rev: 2 }));

    expect(next.views[0]).not.toHaveProperty('title');
  });

  it.each([
    [1, 1],
    [3, 5],
  ])('refuses a put of revision %s when %s is held, as stale, and asks to resync', (rev, held) => {
    const state = folded(emptyViews(), put({ rev: held }));
    const refusal = refusalOf(applyViewEntry({ views: state, entry: put({ rev }) }));

    expect(refusal).toEqual({ code: 'stale', path: 'rev', resync: true });
  });

  it('keeps views of other owners and keys apart', () => {
    const state = folded(first(), put({ key: 'other' }));
    const withHarness = folded(state, put({ owner: { by: 'harness' } }));
    const another = folded(withHarness, put({ owner: { by: 'extension', extension: 'git' } }));

    expect(another.views.map(({ owner, key }) => `${owner.by}:${key}`)).toEqual([
      'extension:main',
      'extension:other',
      'harness:main',
      'extension:main',
    ]);
  });

  it(`refuses a new view when ${String(MAX_VIEWS_PER_CONVERSATION)} are held, but updates one`, () => {
    let state = emptyViews();

    for (let index = 0; index < MAX_VIEWS_PER_CONVERSATION; index += 1) {
      state = folded(state, put({ key: `view-${String(index)}`, order: index }));
    }

    const refusal = refusalOf(applyViewEntry({ views: state, entry: put({ key: 'one-more' }) }));

    expect(refusal).toEqual({ code: 'too_many_views', path: 'key', resync: false });
    expect(folded(state, put({ key: 'view-3', rev: 2 })).views).toHaveLength(
      MAX_VIEWS_PER_CONVERSATION,
    );
  });
});

describe('a patch', () => {
  it('applies on the revision after the held one', () => {
    const next = folded(first(), patch());

    expect(next.views[0]?.rev).toBe(2);
    expect(JSON.stringify(next.views[0]?.root)).toContain('Done');
    expect(JSON.stringify(first().views[0]?.root)).toContain('Build');
  });

  it('keeps the placement and header', () => {
    const next = folded(first(), patch());

    expect(next.views[0]).toMatchObject({ placedAt: 10, surface: 'transcript', key: 'main' });
  });

  it.each([
    [3, 'out_of_order'],
    [1, 'stale'],
  ])('refuses revision %s as %s, and asks to resync', (rev, code) => {
    const refusal = refusalOf(applyViewEntry({ views: first(), entry: patch({ rev }) }));

    expect(refusal).toEqual({ code, path: 'rev', resync: true });
  });

  it('refuses a patch of a view it does not hold, and asks to resync', () => {
    const refusal = refusalOf(applyViewEntry({ views: emptyViews(), entry: patch() }));

    expect(refusal).toEqual({ code: 'unknown_view', path: 'key', resync: true });
  });

  it('refuses a patch whose operation names no component, saying which operation', () => {
    const entry = patch({
      ops: [
        { op: 'remove', id: 'step-1' },
        { op: 'remove', id: 'nowhere' },
      ],
    });

    expect(refusalOf(applyViewEntry({ views: first(), entry }))).toEqual({
      code: 'unknown_id',
      path: 'ops.1',
      resync: false,
    });
  });

  it('applies the operations in order, each on what the one before left', () => {
    const next = folded(
      first(),
      patch({
        ops: [
          { op: 'remove', id: 'step-1' },
          { op: 'append', id: 'steps', items: [{ type: 'text', id: 'step-1', content: 'again' }] },
        ],
      }),
    );

    expect(JSON.stringify(next.views[0]?.root)).toContain('again');
  });

  it('refuses a result that reuses an id, and leaves the state as it was', () => {
    const before = first();
    const entry = patch({
      ops: [{ op: 'append', id: 'steps', items: [{ type: 'text', id: 'title', content: 'dup' }] }],
    });
    const refusal = refusalOf(applyViewEntry({ views: before, entry }));

    expect(refusal).toMatchObject({ code: 'invalid_view', path: 'ops', resync: false });
    expect(refusal.issues).toEqual([{ path: 'root.children.2.items.1', code: 'duplicate_id' }]);
    expect(before).toEqual(first());
  });

  it('refuses a result past the component count', () => {
    const entry = patch({
      ops: ['a', 'b', 'c'].map((prefix) => ({
        op: 'append',
        id: 'steps',
        items: texts({ prefix, count: 200 }),
      })),
    });
    const refusal = refusalOf(applyViewEntry({ views: first(), entry }));

    expect(refusal.code).toBe('invalid_view');
    expect(refusal.issues?.map(({ code }) => code)).toContain('too_many_components');
  });

  it('refuses a result past the depth', () => {
    let deep: unknown = { type: 'text', content: 'bottom' };

    for (let level = 0; level < 7; level += 1) deep = { type: 'stack', children: [deep] };

    const entry = patch({ ops: [{ op: 'replace', id: 'detail-1', with: deep }] });
    const refusal = refusalOf(applyViewEntry({ views: first(), entry }));

    expect(refusal.issues?.map(({ code }) => code)).toContain('too_deep');
  });

  it('refuses a result past the size of a view', () => {
    const big = Array.from({ length: 13 }, (_, index) => ({
      type: 'text',
      id: `big-${String(index)}`,
      content: 'y'.repeat(1_900),
    }));
    const entry = patch({
      ops: [
        { op: 'append', id: 'steps', items: big },
        { op: 'append', id: 'steps', items: big.map((item) => ({ ...item, id: `${item.id}b` })) },
      ],
    });
    const refusal = refusalOf(applyViewEntry({ views: first(), entry }));

    expect(refusal.code).toBe('invalid_view');
    expect(refusal.issues).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('never holds a value of the entry in a refusal', () => {
    const entry = patch({
      ops: [
        { op: 'append', id: 'steps', items: [{ type: 'text', id: 'title', content: 'SECRET' }] },
      ],
    });

    expect(JSON.stringify(refusalOf(applyViewEntry({ views: first(), entry })))).not.toContain(
      'SECRET',
    );
  });

  it('does not change the state it was given when it is applied', () => {
    const before = first();
    const copy = structuredClone(before);

    folded(before, patch());

    expect(before).toEqual(copy);
  });
});

describe('a removal', () => {
  it('drops the view, and only that one', () => {
    const state = folded(first(), put({ key: 'other' }));

    expect(folded(state, removed()).views.map(({ key }) => key)).toEqual(['other']);
  });

  it.each(['removed', 'expired', 'owner-stopped', 'conversation-closed'])('for %s', (reason) => {
    expect(folded(first(), removed({ reason })).views).toEqual([]);
  });

  it('refuses a view it does not hold', () => {
    expect(refusalOf(applyViewEntry({ views: emptyViews(), entry: removed() }))).toMatchObject({
      code: 'unknown_view',
      resync: true,
    });
  });

  it('lets the key be put again from revision 1, placed anew', () => {
    const again = folded(folded(first(), removed()), put({ order: 40 }));

    expect(again.views[0]).toMatchObject({ rev: 1, placedAt: 40 });
  });
});

describe('opened and closed', () => {
  const opened = viewsChannelEntrySchema.parse({
    ...stamp(0),
    type: 'opened',
    catalogue: { major: 1, minor: 0 },
  });
  const closed = viewsChannelEntrySchema.parse({ ...stamp(9), type: 'closed' });

  it('opened starts from nothing', () => {
    expect(folded(first(), opened).views).toEqual([]);
  });

  it('closed ends with no view', () => {
    expect(folded(first(), closed).views).toEqual([]);
  });
});

describe('the size a put is admitted by', () => {
  const header = { owner: { by: 'harness' }, key: 'k', surface: 'status' } as const;
  const codeRoot = (length: number) => ({ type: 'code', text: 'x'.repeat(length) });
  const limit = MAX_CHANNEL_ENTRY_CHARS - VIEW_PUT_MARGIN_CHARS;

  it('is never less than the put written with any stamp the channel can give', () => {
    const root = codeRoot(100);
    const written = JSON.stringify(
      put({
        ...stamp(1_999_999),
        at: 1_900_000_000_000,
        order: 1_999_999,
        rev: 1_999_999,
        root,
        ...header,
      }),
    );

    expect(viewPutEntryChars({ header, root })).toBeGreaterThan(written.length);
  });

  it('fits at the limit and not one character over', () => {
    const base = viewPutEntryChars({ header, root: codeRoot(0) });

    expect(fitsViewPutAdmission({ header, root: codeRoot(limit - base) })).toBe(true);
    expect(fitsViewPutAdmission({ header, root: codeRoot(limit - base + 1) })).toBe(false);
  });

  it('counts the data of the header as well as the root', () => {
    const base = viewPutEntryChars({ header, root: codeRoot(0) });
    const withData = { ...header, data: { note: 'y'.repeat(1_000) } };

    expect(viewPutEntryChars({ header: withData, root: codeRoot(0) })).toBeGreaterThan(
      base + 1_000,
    );
  });
});

describe('a view’s data', () => {
  it('is within bounds up to its size and depth, and not beyond either', () => {
    expect(isDataWithinBounds({ a: [1, { b: null }] })).toBe(true);
    expect(isDataWithinBounds('x'.repeat(MAX_VIEW_DATA_BYTES))).toBe(false);
    expect(isDataWithinBounds(nestedStack(100_000))).toBe(false);
  });
});

describe('the snapshot and the fold agree', () => {
  it('a snapshot of the folded views is a snapshot the schema accepts, in the order they were placed', () => {
    const state = [
      put({ key: 'a', order: 3 }),
      put({ key: 'b', order: 5 }),
      patch({ key: 'a', rev: 2 }),
      put({ key: 'b', rev: 2, order: 80 }),
    ].reduce(folded, emptyViews());
    const snapshot = viewsSnapshotOf({ views: state, cursor: 's7', at: 5 });

    expect(viewsSnapshotSchema.safeParse(snapshot).success).toBe(true);
    expect(snapshot.views.map(({ key, placedAt }) => [key, placedAt])).toEqual([
      ['a', 3],
      ['b', 5],
    ]);
  });

  it('starting from a snapshot and folding the entries after it gives the state of folding all', () => {
    const entries = [put(), patch(), patch({ rev: 3, ops: rawPatch().ops })];
    const all = entries.reduce(folded, emptyViews());
    const [head = put(), ...rest] = entries;
    const snapshot = viewsSnapshotOf({ views: folded(emptyViews(), head), cursor: 's1', at: 1 });

    expect(rest.reduce(folded, { views: snapshot.views })).toEqual(all);
  });

  it('refuses a snapshot that holds a view twice', () => {
    const [view] = first().views;
    const snapshot = viewsSnapshotOf({
      views: { views: [view, view].flatMap((each) => each ?? []) },
      cursor: 's1',
      at: 1,
    });

    expect(viewsSnapshotSchema.safeParse(snapshot).success).toBe(false);
  });
});
