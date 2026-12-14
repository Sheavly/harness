import type { ViewComponentOf, ViewField } from '@sheavly/protocol/view/view.types';
import type { IndexedTarget } from '../action/view-index.types.js';
import type { DirtyValue, LocalSlot } from './local.types.js';

/** The values of a field's options, or `undefined` for a kind that has none. */
function optionValuesOf(field: ViewField): ReadonlySet<string> | undefined {
  return field.kind === 'select' || field.kind === 'multiselect'
    ? new Set(field.options.map(({ value }) => value))
    : undefined;
}

/**
 * What stays of one edited field once the form changed: nothing when the field is gone or is of
 * another kind now, nothing when a select's value is no longer an option, and a multiselect keeps
 * the picks that are still options (nothing when none are).
 */
function keptValue(params: {
  field: ViewField | undefined;
  edited: DirtyValue;
}): DirtyValue | undefined {
  const { field, edited } = params;

  if (field?.kind !== edited.kind) return undefined;

  const options = optionValuesOf(field);

  if (options === undefined || edited.value === null) return edited;

  if (field.kind === 'select') return options.has(edited.value as string) ? edited : undefined;

  const picked = edited.value as string[];
  const stillThere = picked.filter((value) => options.has(value));

  if (stillThere.length === picked.length) return edited;

  return stillThere.length === 0 ? undefined : { kind: edited.kind, value: stillThere };
}

function reconcileForm(params: {
  dirty: ReadonlyMap<string, DirtyValue>;
  form: ViewComponentOf<'form'>;
  slot: LocalSlot;
}): LocalSlot | undefined {
  const { dirty, form, slot } = params;
  const kept = new Map<string, DirtyValue>();
  let changed = false;

  for (const [name, edited] of dirty) {
    const keep = keptValue({ field: form.fields.find((field) => field.name === name), edited });

    if (keep !== undefined) kept.set(name, keep);

    changed ||= keep !== edited;
  }

  if (kept.size === 0) return undefined;

  return changed ? { kind: 'form', dirty: kept } : slot;
}

function reconcileChoice(params: {
  selected: readonly string[];
  choice: ViewComponentOf<'choice'>;
  slot: LocalSlot;
}): LocalSlot | undefined {
  const { selected, choice, slot } = params;

  // An empty pick is the user's own state ("nothing"), not a pick that is gone.
  if (selected.length === 0) return slot;

  const options = new Set(choice.options.map(({ value }) => value));
  const stillThere = selected.filter((value) => options.has(value));

  if (stillThere.length === 0) return undefined;

  return stillThere.length === selected.length ? slot : { kind: 'choice', selected: stillThere };
}

/**
 * What stays of the state a user left on a component after the view changed (spec: it survives a
 * put or a patch that keeps the component's id, and is dropped when the id disappears). `undefined`
 * means nothing stays: the component is gone, is of another kind now, or what the user set no
 * longer fits it (a sort by a column that is gone or no longer sorts here, an option that is gone).
 * A slot that needs no change is returned as it is.
 */
export function reconcileSlot(params: {
  slot: LocalSlot;
  target: IndexedTarget | undefined;
}): LocalSlot | undefined {
  const { slot, target } = params;
  const component = target?.component;

  if (component?.type === 'form' && slot.kind === 'form') {
    return reconcileForm({ dirty: slot.dirty, form: component, slot });
  }

  if (component?.type === 'choice' && slot.kind === 'choice') {
    return reconcileChoice({ selected: slot.selected, choice: component, slot });
  }

  if (component?.type === 'section' && slot.kind === 'section') {
    return component.collapsible === undefined ? undefined : slot;
  }

  if (component?.type === 'table' && slot.kind === 'table') {
    const sorts = component.columns.some(({ key }) => key === slot.sort.by);

    return sorts && component.paging?.sortAction === undefined ? slot : undefined;
  }

  return undefined;
}
