import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { IndexedTarget } from '../action/view-index.types.js';
import type {
  DirtyValue,
  LocalRefusal,
  LocalSlot,
  LocalWrite,
  WrittenSlot,
} from './local.types.js';
import { boundedStrings, cleanValue } from './local-value.utils.js';
import { snapshotOf } from './local-snapshot.utils.js';

const refused = (reason: LocalRefusal): WrittenSlot => ({ ok: false, reason });

function fill(params: {
  form: ViewComponentOf<'form'>;
  slot: LocalSlot | undefined;
  field: string;
  value: unknown;
}): WrittenSlot {
  const { form, slot, field: name, value } = params;
  const field = form.fields.find((candidate) => candidate.name === name);

  if (field === undefined) return refused('unknown_field');

  const cleaned = cleanValue({ field, value });

  if (cleaned === undefined) return refused('invalid_value');

  const dirty = new Map<string, DirtyValue>(slot?.kind === 'form' ? slot.dirty : []);

  dirty.set(name, { kind: field.kind, value: cleaned.value });

  return { ok: true, slot: { kind: 'form', dirty } };
}

function select(params: { choice: ViewComponentOf<'choice'>; values: unknown }): WrittenSlot {
  const { choice, values } = params;

  const selected = boundedStrings({ value: values, maxItems: choice.options.length + 1 });

  return selected ? { ok: true, slot: { kind: 'choice', selected } } : refused('invalid_value');
}

function sortBy(params: {
  target: IndexedTarget;
  table: ViewComponentOf<'table'>;
  slot: LocalSlot | undefined;
  by: string;
}): WrittenSlot {
  const { target, table, slot, by } = params;

  if (table.paging?.sortAction !== undefined) return refused('not_local');

  if (!table.columns.some((column) => column.key === by && column.sortable === true)) {
    return refused('unknown_field');
  }

  const current = snapshotOf({ target, slot });
  const sortedByThis = current.kind === 'table' && current.sort?.by === by;
  const dir = sortedByThis && current.sort?.dir === 'asc' ? 'desc' : 'asc';

  return { ok: true, slot: { kind: 'table', sort: { by, dir } } };
}

/**
 * The slot a component holds after the user's change, or why the change is refused. A change to a
 * component that is not there, or is of another kind than the change is for, is refused, and so is
 * a value the field cannot hold; nothing is thrown.
 */
export function writeSlot(params: {
  target: IndexedTarget | undefined;
  slot: LocalSlot | undefined;
  write: LocalWrite;
}): WrittenSlot {
  const { target, slot, write } = params;
  const component = target?.component;

  if (target === undefined || component === undefined) return refused('unknown_component');

  if (write.kind === 'fill') {
    if (component.type !== 'form') return refused('wrong_kind');

    return fill({ form: component, slot, field: write.field, value: write.value });
  }

  if (write.kind === 'select') {
    return component.type === 'choice'
      ? select({ choice: component, values: write.values })
      : refused('wrong_kind');
  }

  if (write.kind === 'setOpen') {
    return component.type === 'section' && component.collapsible !== undefined
      ? { ok: true, slot: { kind: 'section', open: write.open } }
      : refused('wrong_kind');
  }

  return component.type === 'table'
    ? sortBy({ target, table: component, slot, by: write.by })
    : refused('wrong_kind');
}
