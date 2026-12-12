import type { IndexedTarget } from '../action/view-index.types.js';
import { effectiveValues } from './form-values.utils.js';
import { NO_LOCAL_STATE } from './local.constants.js';
import type { DirtyValue, LocalSlot, LocalSnapshot } from './local.types.js';

const NOTHING_EDITED: ReadonlyMap<string, DirtyValue> = new Map();

/**
 * What a UI reads for a component: the view's own state of it with what the user changed laid
 * over it. A component that is not there, or has no local state, reads as `none`; a slot of
 * another kind than the component is ignored.
 */
export function snapshotOf(params: {
  target: IndexedTarget | undefined;
  slot: LocalSlot | undefined;
}): LocalSnapshot {
  const { target, slot } = params;
  const component = target?.component;

  switch (component?.type) {
    case 'form': {
      const dirty = slot?.kind === 'form' ? slot.dirty : NOTHING_EDITED;

      return {
        kind: 'form',
        values: effectiveValues({ fields: component.fields, dirty }),
        dirty: component.fields.map(({ name }) => name).filter((name) => dirty.has(name)),
      };
    }

    case 'choice':
      return { kind: 'choice', selected: slot?.kind === 'choice' ? slot.selected : undefined };
    case 'section':
      return component.collapsible === undefined
        ? NO_LOCAL_STATE
        : {
            kind: 'section',
            open: slot?.kind === 'section' ? slot.open : component.collapsible === 'open',
          };
    case 'table':
      return { kind: 'table', sort: slot?.kind === 'table' ? slot.sort : component.sort };
    default:
      return NO_LOCAL_STATE;
  }
}

function sameValue(params: { a: unknown; b: unknown }): boolean {
  const { a, b } = params;

  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((item, index) => Object.is(item, b[index]));
  }

  return Object.is(a, b);
}

function sameValues(params: {
  a: Readonly<Record<string, unknown>>;
  b: Readonly<Record<string, unknown>>;
}) {
  const { a, b } = params;
  const names = Object.keys(a);

  return (
    names.length === Object.keys(b).length &&
    names.every((name) => Object.hasOwn(b, name) && sameValue({ a: a[name], b: b[name] }))
  );
}

/** Whether two snapshots say the same, so a reader keeps the one it has and no one is told. */
export function sameSnapshot(params: { a: LocalSnapshot; b: LocalSnapshot }): boolean {
  const { a, b } = params;

  if (a.kind === 'form' && b.kind === 'form') {
    return (
      sameValues({ a: a.values, b: b.values }) &&
      a.dirty.length === b.dirty.length &&
      a.dirty.every((name, index) => name === b.dirty[index])
    );
  }

  if (a.kind === 'choice' && b.kind === 'choice') {
    return sameValue({ a: a.selected, b: b.selected });
  }

  if (a.kind === 'section' && b.kind === 'section') return a.open === b.open;

  if (a.kind === 'table' && b.kind === 'table') {
    return a.sort?.by === b.sort?.by && a.sort?.dir === b.sort?.dir;
  }

  return a.kind === 'none' && b.kind === 'none';
}
