import type { Item } from '@sheavly/protocol/item/item.types';
import type { ItemRecord } from './sessions.types.js';

type ToolCallItem = Extract<Item, { kind: 'tool_call' }>;
type Dropped = { input: boolean; result: boolean; task: boolean };

/** Freezes `value` and everything inside it, one level after the other so no nesting can overflow the stack. */
export function freezeAll<T>(value: T): T {
  const pending: unknown[] = [value];

  while (pending.length > 0) {
    const next = pending.pop();

    // A typed array with elements cannot be frozen (`Object.freeze` throws), so it is left as it is.
    if (
      next !== null &&
      typeof next === 'object' &&
      !ArrayBuffer.isView(next) &&
      !Object.isFrozen(next)
    ) {
      const inner: unknown[] = Object.values(next);

      for (const part of inner) pending.push(part);
      Object.freeze(next);
    }
  }

  return value;
}

/**
 * A frozen copy of `published`, or undefined when it cannot be copied, for whatever reason: a
 * function or symbol (`DataCloneError`), nesting past the engine's limit (`RangeError`) or a getter
 * that throws. The value is a model's or a tool's, so any error of the copy and freeze alone is the
 * value's; the listeners are called outside it, so none of theirs is hidden.
 */
export function copyOrUndefined<T>(published: T): T | undefined {
  try {
    return freezeAll(structuredClone(published));
  } catch (caughtError) {
    // Every Error of the copy is the value's (a `DataCloneError` is one, as is a `TypeError` from a
    // getter); a thrown non-Error is not something the copy does, so it is not hidden.
    if (caughtError instanceof Error) return undefined;

    throw caughtError;
  }
}

/**
 * `item` without the parts `dropped` names, each of which it says it left out. The size of what
 * was left out is unknown here (measuring it is what failed), so a marker holds the smallest size
 * the schema allows: unknown size, at least 1.
 */
function toolWithout(params: { item: ToolCallItem; dropped: Dropped }): ToolCallItem {
  const { item, dropped } = params;
  const { kind, id, name, description, turn, reason, callId, input, result, task } = item;
  const omitted = {
    ...item.omitted,
    ...(dropped.input && { input: 1 }),
    ...(dropped.result && { result: 1 }),
  };

  return {
    kind,
    id,
    name,
    description,
    turn,
    reason,
    ...(callId !== undefined && { callId }),
    ...(input !== undefined && !dropped.input && { input }),
    ...(result !== undefined && !dropped.result && { result }),
    ...(task !== undefined && !dropped.task && { task }),
    ...(Object.keys(omitted).length > 0 && { omitted }),
  };
}

/** The item with only what is a plain string or number: its header, and a marker for each part left out. */
function headerOnly(item: Item): Item {
  if (item.kind === 'message') return { ...item };

  if (item.kind === 'reasoning') {
    return { kind: item.kind, id: item.id, reason: item.reason, omitted: 1 };
  }

  // A marker only for what the item had; a launched task has no marker in the schema.
  const dropped = {
    input: item.input !== undefined,
    result: item.result !== undefined,
    task: true,
  };

  return toolWithout({ item, dropped });
}

/**
 * The forms of a completed `item` to try after the whole one, each lighter than the one before: a
 * tool call without its input, then without its result too (each only when it has it); reasoning
 * without its opaque state. A message holds only strings and has none.
 */
function degradedForms(item: Item): Item[] {
  if (item.kind === 'message') return [];

  if (item.kind === 'reasoning') return [headerOnly(item)];

  const forms: Item[] = [];

  if (item.input !== undefined) {
    forms.push(toolWithout({ item, dropped: { input: true, result: false, task: false } }));
  }

  if (item.result !== undefined) {
    const dropped = { input: item.input !== undefined, result: true, task: false };

    forms.push(toolWithout({ item, dropped }));
  }

  return forms;
}

/**
 * The frozen copy of `published` that every listener is handed, so none can change the run's own
 * objects. The copy is made once and is the event itself when it can be made. An `item_completed`
 * whose item cannot be copied (a function or symbol in a tool's input or artifacts, nesting too
 * deep) is degraded instead of dropped or failed: the first of these forms that copies is used,
 * and what a form leaves out is marked `omitted` in the item, with an unknown size (at least 1).
 * A tool call: without its input; also without its result; header only (every optional part
 * removed, the input and the result marked omitted). Reasoning: without its state, marked omitted.
 * Never throws: if every form failed, the header-only form is used.
 */
export function copiedItemRecord(published: ItemRecord): ItemRecord {
  const whole = copyOrUndefined(published);

  if (whole) return whole;

  const { item: event } = published;

  // Started headers and deltas hold only strings, so a shallow copy is a whole one.
  if (event.type !== 'item_completed') {
    return freezeAll({ ...published, item: { ...event } });
  }

  for (const item of degradedForms(event.item)) {
    const degraded = copyOrUndefined<ItemRecord>({
      ...published,
      item: { type: 'item_completed', item },
    });

    if (degraded) return degraded;
  }

  return freezeAll({
    ...published,
    item: { type: 'item_completed', item: headerOnly(event.item) },
  });
}
