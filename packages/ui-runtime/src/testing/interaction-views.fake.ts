import { KEEP_ACTION, SAVE_ACTION } from './interaction-views.constants.js';

/** What a test says about a component: its id and anything it adds to or overrides in the default. */
type Parts = { id: string } & Record<string, unknown>;

/** A button labelled by its id, calling `save`. */
export function buttonOf(parts: Parts) {
  return { type: 'button', label: parts.id, action: SAVE_ACTION, ...parts };
}

/** A button calling `KEEP_ACTION`, with anything a test adds to it. */
export function keepButtonOf(parts: Parts) {
  return buttonOf({ action: KEEP_ACTION, ...parts });
}

/** The root a test view is built in: a stack holding `children`. */
export function stackOf(...children: object[]) {
  return { type: 'stack', id: 'root', children };
}

/** Options whose labels are their values uppercased. */
export function optionsOf(...values: string[]) {
  return values.map((value) => ({ value, label: value.toUpperCase() }));
}

/** A choice between `a`, `b` and `c`, calling `save`. */
export function choiceOf(parts: Parts) {
  return { type: 'choice', options: optionsOf('a', 'b', 'c'), action: SAVE_ACTION, ...parts };
}

/** A `confirm` holding `child`, the id `ask` unless said. */
export function confirmOf(params: { child: object; id?: string }) {
  return {
    type: 'confirm',
    id: params.id ?? 'ask',
    title: 'Sure?',
    message: 'It cannot be undone',
    confirmLabel: 'Yes',
    tone: 'danger',
    child: params.child,
  };
}

/** A table `tbl` with a column that sorts and one that does not, and no rows. */
export function sortableTable(extras: Record<string, unknown> = {}) {
  return {
    type: 'table',
    id: 'tbl',
    columns: [
      { key: 'name', label: 'Name', sortable: true },
      { key: 'size', label: 'Size' },
    ],
    rows: [],
    ...extras,
  };
}
