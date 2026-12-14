import {
  CORE_COMPONENT_TYPES,
  MAX_VIEW_COMPONENTS,
} from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { describe, expect, it } from 'vitest';
import { resolve } from '../../resolve/resolve.utils.js';
import { viewIndexOf } from '../view-index.utils.js';

const action = { name: 'save' };

function button(id: string, extras: object = {}) {
  return { type: 'button', id, label: id, action, ...extras };
}

function text(id: string) {
  return { type: 'text', id, content: id };
}

/** The index of a tree the way the runtime builds it: the authored tree and what resolve makes of it. */
function indexOf(authored: unknown) {
  return viewIndexOf({ authored, resolved: resolve({ node: authored, widthClass: 'medium' }) });
}

const nameOfTable = {
  type: 'table',
  id: 'tbl',
  columns: [{ key: 'name', label: 'Name' }],
  rows: [{ id: 'row-1', cells: { name: 'a' }, actions: [button('row-act')] }],
  paging: { next: action },
};

describe('viewIndexOf', () => {
  it('indexes the components with an id inside every container, never a row id', () => {
    const { targets } = indexOf({
      type: 'stack',
      id: 'root',
      children: [
        { type: 'section', id: 'sec', title: 'S', actions: [button('sec-act')], children: [] },
        { type: 'list', id: 'lst', items: [button('item-btn')] },
        { type: 'kv', id: 'kv', items: [{ label: 'k', value: text('kv-text') }] },
        nameOfTable,
      ],
    });

    expect([...targets.keys()].sort()).toEqual(
      ['item-btn', 'kv', 'kv-text', 'lst', 'root', 'row-act', 'sec', 'sec-act', 'tbl'].sort(),
    );
    expect(targets.has('row-1')).toBe(false);
  });

  it('walks the components inside every core type that can hold one, and says so for each of the sixteen', () => {
    // Containers hold components (their children, actions, cells, items or child); leaves hold none.
    // A core type the protocol adds fails here until it is put on one side, and a container then
    // needs a position its walk reads (the cases below).
    const containers = ['stack', 'section', 'list', 'kv', 'table', 'confirm'];
    const leaves = [
      'divider',
      'text',
      'code',
      'progress',
      'link',
      'image',
      'log',
      'button',
      'form',
      'choice',
    ];

    expect([...containers, ...leaves].sort()).toEqual([...CORE_COMPONENT_TYPES].sort());

    const { targets } = indexOf({
      type: 'stack',
      id: 'root',
      children: [
        { type: 'section', id: 'sec', title: 'S', children: [button('in-section')] },
        {
          type: 'confirm',
          id: 'ask',
          title: 'T',
          message: 'M',
          confirmLabel: 'Yes',
          tone: 'warning',
          child: button('in-confirm'),
        },
        {
          type: 'table',
          id: 'tbl',
          columns: [{ key: 'name', label: 'Name' }],
          rows: [{ id: 'r1', cells: { name: text('in-cell') }, actions: [button('in-row')] }],
        },
        { type: 'kv', id: 'kv', items: [{ label: 'k', value: text('in-kv') }] },
      ],
    });

    for (const id of ['in-section', 'in-confirm', 'in-cell', 'in-row', 'in-kv']) {
      expect(targets.has(id)).toBe(true);
    }
  });

  it('marks a confirm child as gated by its confirm and not the confirm itself', () => {
    const { targets } = indexOf({
      type: 'confirm',
      id: 'ask',
      title: 'Sure?',
      message: 'Really',
      confirmLabel: 'Yes',
      tone: 'danger',
      child: button('delete', { style: 'danger' }),
    });

    expect(targets.get('delete')?.gatedBy).toBe('ask');
    expect(targets.get('ask')).not.toHaveProperty('gatedBy');
  });

  it('lists the ids a user acts on in document order, a confirm child only through its confirm', () => {
    const { interactiveIds } = indexOf({
      type: 'stack',
      id: 'root',
      children: [
        text('intro'),
        button('first'),
        {
          type: 'confirm',
          id: 'ask',
          title: 'T',
          message: 'M',
          confirmLabel: 'Yes',
          tone: 'warning',
          child: button('gated'),
        },
        { type: 'table', id: 'plain', columns: [], rows: [] },
        nameOfTable,
        {
          type: 'form',
          id: 'frm',
          fields: [],
          submit: { label: 'Go', action },
        },
        button('last'),
      ],
    });

    expect(interactiveIds).toEqual(['first', 'ask', 'tbl', 'row-act', 'frm', 'last']);
  });

  it('answers with the authored id of an opaque node whose fallback is drawn', () => {
    const { targets } = indexOf({
      type: 'stack',
      id: 'root',
      children: [
        {
          type: 'chart',
          id: 'chart-1',
          fallback: { type: 'stack', id: 'fb', children: [button('fb-btn')] },
          children: [button('hidden-child')],
        },
      ],
    });

    expect(targets.get('fb-btn')?.authoredId).toBe('chart-1');
    expect(targets.get('fb')?.authoredId).toBe('chart-1');
    expect(targets.has('hidden-child')).toBe(false);
  });

  it('keeps the id of a fallback component when the opaque node has none', () => {
    const { targets } = indexOf({
      type: 'stack',
      id: 'root',
      children: [{ type: 'chart', fallback: button('fb-btn') }],
    });

    expect(targets.get('fb-btn')?.authoredId).toBe('fb-btn');
  });

  it('never indexes a confirm that stands inside an opaque node’s children', () => {
    const { targets, interactiveIds } = indexOf({
      type: 'stack',
      id: 'root',
      children: [
        {
          type: 'chart',
          id: 'c',
          alt: 'a chart',
          children: [
            {
              type: 'confirm',
              id: 'sneaky',
              title: 'T',
              message: 'M',
              confirmLabel: 'Yes',
              tone: 'warning',
              child: button('sneaky-child'),
            },
          ],
        },
      ],
    });

    expect(targets.has('sneaky')).toBe(false);
    expect(targets.has('sneaky-child')).toBe(false);
    expect(interactiveIds).toEqual([]);
  });

  it('does not index what the resolved tree does not hold, whatever the authored tree says', () => {
    const authored = { type: 'stack', id: 'root', children: [button('shown'), button('hidden')] };
    const resolved = { type: 'stack', id: 'root', children: [button('shown')] };

    const { targets } = viewIndexOf({ authored, resolved: resolved as ViewComponent });

    expect([...targets.keys()].sort()).toEqual(['root', 'shown']);
  });

  it('lets the first of two components with one id win', () => {
    const { targets } = indexOf({
      type: 'stack',
      children: [button('same', { label: 'one' }), button('same', { label: 'two' })],
    });

    expect(targets.get('same')?.component).toMatchObject({ label: 'one' });
  });

  it('stops walking after the most components a view may hold', () => {
    const many = {
      type: 'stack',
      id: 'root',
      children: Array.from({ length: MAX_VIEW_COMPONENTS * 2 }, (_, index) => text(`t${index}`)),
    };
    const { targets } = viewIndexOf({ authored: many, resolved: many as ViewComponent });

    expect(targets.size).toBeLessThanOrEqual(MAX_VIEW_COMPONENTS);
  });

  it('returns within its bound on a cyclic tree and an empty index for a value that is no tree', () => {
    const cyclic: Record<string, unknown> = { type: 'stack', id: 'loop' };

    cyclic.children = [cyclic];

    expect(viewIndexOf({ authored: cyclic, resolved: cyclic as ViewComponent }).targets.size).toBe(
      1,
    );
    expect(
      viewIndexOf({ authored: 7, resolved: 'x' as unknown as ViewComponent }).targets.size,
    ).toBe(0);
  });
});
