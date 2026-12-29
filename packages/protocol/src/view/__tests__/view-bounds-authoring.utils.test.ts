import { describe, expect, it } from 'vitest';
import { walkTree, walkView } from '../view-bounds.utils.js';

const markdown = { type: 'markdown', source: '# x' };

describe('walkTree with authoring types', () => {
  it('refuses an authoring type by default, as an unknown component', () => {
    expect(walkView({ type: 'stack', children: [markdown] })).toEqual([
      { path: 'root.children.0', code: 'unknown_component' },
    ]);
  });

  it('lets one stand where any component may, and counts it as one component', () => {
    const root = { type: 'stack', children: [markdown, { type: 'divider' }] };

    expect(walkTree({ root, keepUnknown: false, authoringTypes: ['markdown'] })).toEqual([]);
  });

  it('still refuses it where only a core component fits, and still checks its id', () => {
    const inCell = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ id: 'r1', cells: { a: markdown } }],
    };
    const duplicated = {
      type: 'stack',
      children: [
        { type: 'divider', id: 'a' },
        { ...markdown, id: 'a' },
      ],
    };

    expect(walkTree({ root: inCell, keepUnknown: false, authoringTypes: ['markdown'] })).toEqual([
      { path: 'root.rows.r1.cells.a', code: 'unknown_component' },
    ]);
    expect(
      walkTree({ root: duplicated, keepUnknown: false, authoringTypes: ['markdown'] }),
    ).toEqual([{ path: 'root.children.1', code: 'duplicate_id' }]);
  });

  it('does not read what is inside an authoring component', () => {
    const root = { type: 'stack', children: [{ ...markdown, children: [{ type: 'nope' }] }] };

    expect(walkTree({ root, keepUnknown: false, authoringTypes: ['markdown'] })).toEqual([]);
  });
});
