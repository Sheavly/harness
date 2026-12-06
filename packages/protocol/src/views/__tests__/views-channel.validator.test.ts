import { describe, expect, it } from 'vitest';
import { CATALOGUE_VERSION } from '../../view/catalogue.constants.js';
import { UNKNOWN_COMPONENT_CODE } from '../../view/component.constants.js';
import { MAX_VIEW_JSON_DEPTH } from '../../view/view.constants.js';
import { validateView } from '../../view/view-validate.utils.js';
import { viewsChannelEntrySchema, viewsSnapshotSchema } from '../views-channel.validator.js';
import { MAX_PATCH_OPS, MAX_VIEWS_PER_CONVERSATION } from '../views.constants.js';
import {
  nestedStack,
  rawPatch,
  rawPut,
  sampleRoot,
  stamp,
  texts,
} from '../testing/views-fixtures.fake.js';

const accepts = (value: unknown) => viewsChannelEntrySchema.safeParse(value).success;

/** The messages and paths of what the schema refused: what a caller may see of it. */
function issuesOf(value: unknown) {
  const parsed = viewsChannelEntrySchema.safeParse(value);

  return parsed.success ? [] : parsed.error.issues.map(({ message, path }) => ({ message, path }));
}

/** A value `depth` arrays deep, built without recursion. */
function nestedArray(depth: number): unknown {
  let nested: unknown = 1;

  for (let level = 0; level < depth; level += 1) nested = [nested];

  return nested;
}

const opened = { ...stamp(0), type: 'opened', catalogue: CATALOGUE_VERSION };

describe('opened and closed', () => {
  it('opened carries the catalogue version and starts the channel from 0', () => {
    expect(accepts(opened)).toBe(true);
    expect(accepts({ ...opened, catalogue: undefined })).toBe(false);
    expect(accepts({ ...opened, catalogue: { major: 1 } })).toBe(false);
    expect(accepts({ ...opened, catalogue: { major: 1, minor: 0, extra: 1 } })).toBe(false);
    expect(accepts({ ...opened, ...stamp(1) })).toBe(false);
    expect(accepts({ ...opened, cursor: 'b0' })).toBe(false);
  });

  it('closed is numbered, and each names this channel and no other', () => {
    expect(accepts({ ...stamp(7), type: 'closed' })).toBe(true);
    expect(accepts({ ...stamp(7), type: 'closed', channel: 'usage' })).toBe(false);
    expect(accepts({ ...opened, channel: 'usage' })).toBe(false);
    expect(accepts({ ...stamp(7), type: 'closed', cursor: 'b7' })).toBe(false);
  });
});

describe('view_put', () => {
  it('takes a view with the catalogue’s components', () => {
    expect(accepts(rawPut())).toBe(true);
  });

  it.each(['transcript', 'status', 'panel', 'notification'])('takes the surface %s', (surface) => {
    expect(
      accepts(
        rawPut({ surface, title: 'A title', ...(surface === 'notification' && { ttl: 5_000 }) }),
      ),
    ).toBe(true);
  });

  it('refuses a surface that is not one, and `prompt`, which is another issue’s request', () => {
    expect(accepts(rawPut({ surface: 'prompt' }))).toBe(false);
    expect(accepts(rawPut({ surface: 'sidebar' }))).toBe(false);
  });

  it('needs a title for a panel and a notification, and none for the others', () => {
    expect(accepts(rawPut({ surface: 'panel' }))).toBe(false);
    expect(accepts(rawPut({ surface: 'notification', ttl: 2_000 }))).toBe(false);
    expect(accepts(rawPut({ surface: 'status' }))).toBe(true);
  });

  it('refuses a title that is blank, over 120 characters or more than one line', () => {
    const titled = (title: string) => rawPut({ surface: 'panel', title });

    expect(accepts(titled('x'.repeat(120)))).toBe(true);
    expect(accepts(titled('x'.repeat(121)))).toBe(false);
    expect(accepts(titled(''))).toBe(false);
    expect(accepts(titled('two\nlines'))).toBe(false);
    expect(accepts(titled('esc\u001b[2J'))).toBe(false);
  });

  it('takes a ttl on a notification only, from 1,000 to 60,000 ms', () => {
    const notification = (ttl: number) => rawPut({ surface: 'notification', title: 'T', ttl });

    expect(accepts(notification(1_000))).toBe(true);
    expect(accepts(notification(60_000))).toBe(true);
    expect(accepts(notification(999))).toBe(false);
    expect(accepts(notification(60_001))).toBe(false);
    expect(accepts(notification(1_500.5))).toBe(false);
    expect(accepts(rawPut({ surface: 'panel', title: 'T', ttl: 5_000 }))).toBe(false);
  });

  it('takes an owner that is an extension by its name or the harness, and nothing else', () => {
    expect(accepts(rawPut({ owner: { by: 'harness' } }))).toBe(true);
    expect(accepts(rawPut({ owner: { by: 'harness', extension: 'build' } }))).toBe(false);
    expect(accepts(rawPut({ owner: { by: 'extension' } }))).toBe(false);
    expect(accepts(rawPut({ owner: { by: 'extension', extension: 'Not Kebab' } }))).toBe(false);
    expect(accepts(rawPut({ owner: { by: 'user' } }))).toBe(false);
  });

  it('takes a key of the view key shape, a qualified kind, an anchor node and a positive revision', () => {
    expect(accepts(rawPut({ key: 'a.b_c-1', kind: 'build.report', anchor: { node: 'a1' } }))).toBe(
      true,
    );
    expect(accepts(rawPut({ key: 'Upper' }))).toBe(false);
    expect(accepts(rawPut({ key: 'k'.repeat(129) }))).toBe(false);
    expect(accepts(rawPut({ kind: 'noextension' }))).toBe(false);
    expect(accepts(rawPut({ anchor: { node: 'tree' } }))).toBe(false);
    expect(accepts(rawPut({ anchor: { node: 'a1', more: 1 } }))).toBe(false);
    expect(accepts(rawPut({ rev: 0 }))).toBe(false);
    expect(accepts(rawPut({ rev: 1.5 }))).toBe(false);
  });

  it('is numbered and carries the order of its write, which placement needs', () => {
    expect(accepts(rawPut({ order: undefined }))).toBe(false);
    expect(accepts(rawPut({ order: -1 }))).toBe(false);
    expect(accepts(rawPut({ cursor: 'b4' }))).toBe(false);
  });

  it('refuses a field it does not know', () => {
    expect(accepts(rawPut({ extra: true }))).toBe(false);
  });

  it('takes data up to 16,384 bytes, for an override', () => {
    expect(accepts(rawPut({ data: { any: ['json', 1, null] } }))).toBe(true);
    expect(accepts(rawPut({ data: 'x'.repeat(16_382) }))).toBe(true);
    expect(accepts(rawPut({ data: 'x'.repeat(16_383) }))).toBe(false);
  });

  it(`takes data ${String(MAX_VIEW_JSON_DEPTH)} levels deep and refuses one more`, () => {
    // The innermost value is a level too.
    expect(accepts(rawPut({ data: nestedArray(MAX_VIEW_JSON_DEPTH - 1) }))).toBe(true);
    expect(accepts(rawPut({ data: nestedArray(MAX_VIEW_JSON_DEPTH) }))).toBe(false);
  });

  it.each([2_000, 100_000])(
    'refuses data %s levels deep as too big, by path and without throwing',
    (depth) => {
      expect(issuesOf(rawPut({ data: nestedArray(depth) }))).toContainEqual({
        message: 'too_big',
        path: ['data'],
      });
    },
  );
});

describe('view_put root', () => {
  it('refuses what the catalogue refuses, by code and path, never by value', () => {
    // A cell takes a core component only: an unknown type there is no node a runtime could degrade.
    const root = {
      type: 'table',
      columns: [{ key: 'name', label: 'Name' }],
      rows: [{ id: 'r1', cells: { name: { type: 'markdown', content: 'SECRET-VALUE' } } }],
    };
    const issues = issuesOf(rawPut({ root }));

    expect(issues.length).toBeGreaterThan(0);
    expect(JSON.stringify(issues)).not.toContain('SECRET-VALUE');
    expect(issues).toContainEqual({
      message: 'unknown_component',
      path: ['root', 'rows', 'r1', 'cells', 'name'],
    });
  });

  it('reports the unknown-component code as the issue message, which readers match on', () => {
    const root = { type: 'kv', items: [{ label: 'k', value: { type: 'markdown' } }] };

    expect(UNKNOWN_COMPONENT_CODE).toBe('unknown_component');
    expect(issuesOf(rawPut({ root })).map(({ message }) => message)).toEqual([
      UNKNOWN_COMPONENT_CODE,
    ]);
  });

  it('keeps a component of a type it does not know where a container holds components', () => {
    const root = { type: 'stack', children: [{ type: 'markdown', content: 'SECRET-VALUE' }] };

    expect(accepts(rawPut({ root }))).toBe(true);
    expect(JSON.stringify(viewsChannelEntrySchema.parse(rawPut({ root })))).not.toContain(
      'SECRET-VALUE',
    );
    expect(accepts(rawPut({ root: { type: 'stack', children: [{ type: 'Not A Name' }] } }))).toBe(
      false,
    );
  });

  it('refuses a duplicate id, a depth of 9 and a view of more than 500 components', () => {
    const duplicate = {
      type: 'stack',
      children: texts({ prefix: 'a', count: 1 }).concat(texts({ prefix: 'a', count: 1 })),
    };
    let deep: unknown = { type: 'text', content: 'x' };

    for (let level = 1; level < 9; level += 1) deep = { type: 'stack', children: [deep] };

    const wide = {
      type: 'stack',
      children: Array.from({ length: 6 }, () => ({
        type: 'stack',
        children: texts({ prefix: 'w', count: 90 }).map(({ id: _id, ...rest }) => rest),
      })),
    };

    expect(issuesOf(rawPut({ root: duplicate })).map(({ message }) => message)).toContain(
      'duplicate_id',
    );
    expect(issuesOf(rawPut({ root: deep })).map(({ message }) => message)).toContain('too_deep');
    expect(issuesOf(rawPut({ root: wide })).map(({ message }) => message)).toContain(
      'too_many_components',
    );
  });

  it('refuses a hostile nest without throwing, and a root over 48 KiB', () => {
    expect(accepts(rawPut({ root: nestedStack(20_000) }))).toBe(false);
    expect(accepts(rawPut({ root: { type: 'code', text: 'x'.repeat(48_000) } }))).toBe(true);
    expect(
      accepts(
        rawPut({
          root: {
            type: 'stack',
            children: [
              { type: 'code', text: 'x'.repeat(48_000) },
              { type: 'code', text: 'x'.repeat(1_200) },
            ],
          },
        }),
      ),
    ).toBe(false);
  });

  it('refuses an entry that does not fit what a channel stores, though its root and data each do', () => {
    const code = { type: 'code', text: 'x'.repeat(24_500) };
    const root = { type: 'stack', children: [code, code] };
    const data = 'd'.repeat(16_370);

    expect(validateView(root)).toEqual([]);
    expect(accepts(rawPut({ root }))).toBe(true);
    expect(accepts(rawPut({ data }))).toBe(true);
    expect(accepts(rawPut({ root, data }))).toBe(false);
  });
});

describe('view_patch', () => {
  it('takes replace, append and remove by component id', () => {
    expect(accepts(rawPatch())).toBe(true);
    expect(
      accepts(
        rawPatch({ ops: [{ op: 'append', id: 'steps', items: texts({ prefix: 'n', count: 2 }) }] }),
      ),
    ).toBe(true);
    expect(accepts(rawPatch({ ops: [{ op: 'remove', id: 'step-1' }] }))).toBe(true);
  });

  it(`takes 1 to ${String(MAX_PATCH_OPS)} operations`, () => {
    const remove = { op: 'remove', id: 'step-1' };

    expect(accepts(rawPatch({ ops: [] }))).toBe(false);
    expect(accepts(rawPatch({ ops: Array.from({ length: MAX_PATCH_OPS }, () => remove) }))).toBe(
      true,
    );
    expect(
      accepts(rawPatch({ ops: Array.from({ length: MAX_PATCH_OPS + 1 }, () => remove) })),
    ).toBe(false);
  });

  it('refuses an operation that is not one, has no id, an id of the wrong shape or a field it does not know', () => {
    expect(accepts(rawPatch({ ops: [{ op: 'move', id: 'a' }] }))).toBe(false);
    expect(accepts(rawPatch({ ops: [{ op: 'remove' }] }))).toBe(false);
    expect(accepts(rawPatch({ ops: [{ op: 'remove', id: 'Bad Id' }] }))).toBe(false);
    expect(accepts(rawPatch({ ops: [{ op: 'remove', id: 'a', extra: 1 }] }))).toBe(false);
    expect(accepts(rawPatch({ ops: [{ op: 'replace', id: 'a' }] }))).toBe(false);
  });

  it('checks what an operation brings: a replacement is a component within the bounds', () => {
    const replace = (value: unknown) =>
      rawPatch({ ops: [{ op: 'replace', id: 'a', with: value }] });

    expect(accepts(replace({ type: 'divider' }))).toBe(true);
    expect(accepts(replace({ type: 'markdown', content: 'x' }))).toBe(true);
    expect(accepts(replace({ type: 'Not A Name' }))).toBe(false);
    expect(accepts(replace({ type: 'text' }))).toBe(false);
  });

  it('takes components, table rows or log lines to append, 1 to 200, and refuses a mix', () => {
    const append = (items: unknown) => rawPatch({ ops: [{ op: 'append', id: 'a', items }] });

    expect(accepts(append([{ id: 'r1', cells: { name: 'a' } }]))).toBe(true);
    expect(accepts(append([{ text: [{ text: 'a line' }] }]))).toBe(true);
    expect(accepts(append([]))).toBe(false);
    expect(accepts(append(texts({ prefix: 'a', count: 200 })))).toBe(true);
    expect(accepts(append(texts({ prefix: 'a', count: 201 })))).toBe(false);
    expect(accepts(append([{ type: 'divider' }, { id: 'r1', cells: {} }]))).toBe(false);
    expect(accepts(append([{ type: 'unknown-thing' }]))).toBe(true);
    expect(accepts(append([{ type: 'Unknown Thing' }]))).toBe(false);
    expect(accepts(append('not a list'))).toBe(false);
  });

  it('refuses an appended component that is too deep, without throwing', () => {
    const items = [nestedStack(20_000)];

    expect(accepts(rawPatch({ ops: [{ op: 'append', id: 'a', items }] }))).toBe(false);
  });

  it('refuses a patch that does not fit what a channel stores', () => {
    const big = (index: number) => ({
      op: 'append',
      id: 'steps',
      items: [{ type: 'code', id: `c${String(index)}`, text: 'x'.repeat(24_000) }],
    });

    expect(accepts(rawPatch({ ops: [big(1), big(2)] }))).toBe(true);
    expect(accepts(rawPatch({ ops: [big(1), big(2), big(3)] }))).toBe(false);
  });

  it('needs an owner, a key and a revision; the order is optional', () => {
    expect(accepts(rawPatch({ rev: 0 }))).toBe(false);
    expect(accepts(rawPatch({ key: undefined }))).toBe(false);
    expect(accepts(rawPatch({ owner: undefined }))).toBe(false);
    expect(accepts(rawPatch({ order: 4 }))).toBe(true);
  });
});

describe('view_removed', () => {
  const removed = (overrides: Record<string, unknown> = {}) => ({
    ...stamp(3),
    type: 'view_removed',
    owner: { by: 'harness' },
    key: 'main',
    reason: 'removed',
    ...overrides,
  });

  it.each(['removed', 'expired', 'owner-stopped', 'conversation-closed'])(
    'takes the reason %s',
    (reason) => {
      expect(accepts(removed({ reason }))).toBe(true);
    },
  );

  it('refuses another reason, a missing key and a field it does not know', () => {
    expect(accepts(removed({ reason: 'gone' }))).toBe(false);
    expect(accepts(removed({ reason: undefined }))).toBe(false);
    expect(accepts(removed({ key: undefined }))).toBe(false);
    expect(accepts(removed({ extra: 1 }))).toBe(false);
  });
});

describe('an entry of another type or channel', () => {
  it('is refused', () => {
    expect(accepts({ ...rawPut(), type: 'view_replaced' })).toBe(false);
    expect(accepts({ ...rawPut(), channel: 'tree' })).toBe(false);
    expect(accepts({ ...rawPut(), channel: 'usage' })).toBe(false);
  });
});

describe('the views snapshot', () => {
  const record = (key: string, overrides: Record<string, unknown> = {}) => ({
    owner: { by: 'extension', extension: 'build' },
    key,
    surface: 'transcript',
    rev: 1,
    root: sampleRoot(),
    placedAt: 4,
    ...overrides,
  });
  const snapshot = (views: unknown[]) => ({ ...stamp(5), type: 'snapshot', views });
  const snapshotAccepts = (value: unknown) => viewsSnapshotSchema.safeParse(value).success;

  it('holds views with their revision, root and placement', () => {
    expect(snapshotAccepts(snapshot([]))).toBe(true);
    expect(snapshotAccepts(snapshot([record('a'), record('b')]))).toBe(true);
  });

  it('refuses a view without a placement, a negative one, a bad root or a header that breaks its rules', () => {
    expect(snapshotAccepts(snapshot([record('a', { placedAt: undefined })]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a', { placedAt: -1 })]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a', { root: { type: 'Not A Name' } })]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a', { root: { content: 'no type' } })]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a', { surface: 'panel' })]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a', { rev: 0 })]))).toBe(false);
  });

  it('holds each view once, by owner and key, and no more than 256', () => {
    const harness = { owner: { by: 'harness' } };

    expect(snapshotAccepts(snapshot([record('a'), record('a')]))).toBe(false);
    expect(snapshotAccepts(snapshot([record('a'), record('a', harness)]))).toBe(true);
    expect(
      snapshotAccepts(
        snapshot([record('a'), record('a', { owner: { by: 'extension', extension: 'git' } })]),
      ),
    ).toBe(true);

    const many = (count: number) =>
      Array.from({ length: count }, (_, index) =>
        record(`v${String(index)}`, { root: { type: 'divider' } }),
      );

    expect(snapshotAccepts(snapshot(many(MAX_VIEWS_PER_CONVERSATION)))).toBe(true);
    expect(snapshotAccepts(snapshot(many(MAX_VIEWS_PER_CONVERSATION + 1)))).toBe(false);
  });

  it('is a snapshot of this channel, not another’s, and is not an entry of the log', () => {
    expect(snapshotAccepts({ ...snapshot([]), channel: 'usage' })).toBe(false);
    expect(accepts(snapshot([]))).toBe(false);
  });
});
