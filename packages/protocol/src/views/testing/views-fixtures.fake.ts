import { VIEWS_CHANNEL_NAME } from '../../node/node.constants.js';
import {
  viewPatchEntrySchema,
  viewPutEntrySchema,
  viewRemovedEntrySchema,
} from '../views-channel.validator.js';
import type { ViewPatchEntry, ViewPutEntry, ViewRemovedEntry } from '../views.types.js';

/** Test-only: a view root that has a component of every kind a patch can address. */
export function sampleRoot(): Record<string, unknown> {
  return {
    type: 'stack',
    id: 'root',
    children: [
      { type: 'text', id: 'title', content: 'Build' },
      {
        type: 'section',
        id: 'details',
        title: 'Details',
        children: [{ type: 'text', id: 'detail-1', content: 'one' }],
      },
      { type: 'list', id: 'steps', items: [{ type: 'text', id: 'step-1', content: 'first' }] },
      {
        type: 'table',
        id: 'results',
        columns: [{ key: 'name', label: 'Name' }],
        rows: [{ id: 'row-1', cells: { name: 'a' } }],
      },
      { type: 'log', id: 'output', lines: [{ text: [{ text: 'started' }] }] },
      { type: 'log', id: 'bound', source: { kind: 'node-output', node: 'c1' } },
      { type: 'progress', id: 'bar', state: 'running', value: 0.5 },
    ],
  };
}

/** Test-only: the fields every entry of the views channel has, for the cursor at `position`. */
export function stamp(position: number) {
  return { channel: VIEWS_CHANNEL_NAME, cursor: `s${String(position)}`, at: 1_000 + position };
}

/** Test-only: a `view_put` of the extension `build`'s view `main`, as plain data. */
export function rawPut(overrides: Record<string, unknown> = {}) {
  return {
    ...stamp(1),
    order: 10,
    type: 'view_put',
    owner: { by: 'extension', extension: 'build' },
    key: 'main',
    surface: 'transcript',
    rev: 1,
    root: sampleRoot(),
    ...overrides,
  };
}

/** Test-only: a valid `view_put`, parsed. */
export function put(overrides: Record<string, unknown> = {}): ViewPutEntry {
  return viewPutEntrySchema.parse(rawPut(overrides));
}

/** Test-only: a `view_patch` of the view `put` makes, as plain data. */
export function rawPatch(overrides: Record<string, unknown> = {}) {
  return {
    ...stamp(2),
    type: 'view_patch',
    owner: { by: 'extension', extension: 'build' },
    key: 'main',
    rev: 2,
    ops: [{ op: 'replace', id: 'title', with: { type: 'text', id: 'title', content: 'Done' } }],
    ...overrides,
  };
}

/** Test-only: a valid `view_patch`, parsed. */
export function patch(overrides: Record<string, unknown> = {}): ViewPatchEntry {
  return viewPatchEntrySchema.parse(rawPatch(overrides));
}

/** Test-only: a valid `view_removed` of the view `put` makes, parsed. */
export function removed(overrides: Record<string, unknown> = {}): ViewRemovedEntry {
  return viewRemovedEntrySchema.parse({
    ...stamp(3),
    type: 'view_removed',
    owner: { by: 'extension', extension: 'build' },
    key: 'main',
    reason: 'removed',
    ...overrides,
  });
}

/** Test-only: a text inside `depth` stacks, one in the next: deeper than a recursive parse could take. */
export function nestedStack(depth: number): unknown {
  let nested: unknown = { type: 'text', content: 'x' };

  for (let level = 0; level < depth; level += 1) nested = { type: 'stack', children: [nested] };

  return nested;
}

/** Test-only: `count` text components with ids `<prefix>-<n>`, for a patch that grows a view. */
export function texts(params: { prefix: string; count: number }) {
  return Array.from({ length: params.count }, (_, index) => ({
    type: 'text',
    id: `${params.prefix}-${String(index)}`,
    content: 'x',
  }));
}
