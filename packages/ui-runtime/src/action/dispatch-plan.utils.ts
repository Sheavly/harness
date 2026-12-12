import type { ComponentId } from '@sheavly/protocol/view/view.types';
import type { LocalState } from '../local/local.types.js';
import type { ActionRequest } from './action.types.js';
import { INVALID_INPUT_MESSAGE } from './action.constants.js';
import type { ActionReference, DispatchOutcome } from './dispatch.types.js';
import { choiceSelection, formSubmission } from './form-submission.utils.js';
import type { IndexedTarget, ViewIndex } from './view-index.types.js';

/** One component of the index in the middle of a plan: with its id, which the index keys it by. */
type Subject = { id: ComponentId; target: IndexedTarget };

function refused(params: {
  reason: 'not_interactive' | 'confirm_required' | 'invalid';
  slot: ComponentId;
  error?: string;
}): DispatchOutcome {
  return { ok: false, ...params };
}

function planForm(params: {
  subject: Subject;
  form: Extract<IndexedTarget['component'], { type: 'form' }>;
  request: ActionRequest;
  local: LocalState;
}): DispatchOutcome {
  const { subject, form, request, local } = params;
  const snapshot = local.read({ view: request.view, id: subject.id });
  const submission = formSubmission({
    form,
    values: snapshot.kind === 'form' ? snapshot.values : {},
  });

  if (!submission.ok) {
    return { ok: false, reason: 'invalid', slot: subject.id, fieldErrors: submission.fieldErrors };
  }

  return {
    ok: true,
    plan: {
      slot: subject.id,
      component: subject.target.authoredId,
      action: form.submit.action,
      values: submission.values,
      fieldNames: form.fields.map(({ name }) => name),
      forgets: subject.id,
    },
  };
}

function planChoice(params: {
  subject: Subject;
  choice: Extract<IndexedTarget['component'], { type: 'choice' }>;
  request: ActionRequest;
  local: LocalState;
}): DispatchOutcome {
  const { subject, choice, request, local } = params;
  const held = local.read({ view: request.view, id: subject.id });
  const picked = request.selected ?? (held.kind === 'choice' ? held.selected : undefined) ?? [];
  const selection = choiceSelection({ choice, selected: picked });

  if (!selection.ok) {
    return refused({ reason: 'invalid', slot: subject.id, error: selection.message });
  }

  return {
    ok: true,
    plan: {
      slot: subject.id,
      component: subject.target.authoredId,
      action: choice.action,
      values: selection.values,
      forgets: subject.id,
    },
  };
}

/**
 * The reference of a page turn. `page` comes from a caller, so only the two literals name one, and
 * only as an own property of the table's paging: `toString`, `constructor` and `__proto__` name
 * nothing, and neither does `sortAction`, which is not a page.
 */
function pagingAction(params: {
  paging: Extract<IndexedTarget['component'], { type: 'table' }>['paging'];
  page: unknown;
}): ActionReference | undefined {
  const { paging, page } = params;

  if (paging === undefined || (page !== 'next' && page !== 'prev')) return undefined;

  return Object.hasOwn(paging, page) ? paging[page] : undefined;
}

/** A table's paging is its references' payload only; its sort sends the column and the direction. */
function planTable(params: {
  subject: Subject;
  table: Extract<IndexedTarget['component'], { type: 'table' }>;
  request: ActionRequest;
}): DispatchOutcome {
  const { subject, table, request } = params;
  const { paging } = table;
  const base = { slot: subject.id, component: subject.target.authoredId };

  if (request.page !== undefined) {
    const action = pagingAction({ paging, page: request.page });

    return action
      ? { ok: true, plan: { ...base, action } }
      : refused({ reason: 'not_interactive', slot: subject.id });
  }

  if (request.sortBy === undefined || paging?.sortAction === undefined) {
    return refused({ reason: 'not_interactive', slot: subject.id });
  }

  const column = table.columns.find(({ key }) => key === request.sortBy);

  if (column?.sortable !== true) {
    return refused({ reason: 'invalid', slot: subject.id, error: INVALID_INPUT_MESSAGE });
  }

  const reversed = table.sort?.by === column.key && table.sort.dir === 'asc';

  return {
    ok: true,
    plan: {
      ...base,
      action: paging.sortAction,
      values: { by: column.key, dir: reversed ? 'desc' : 'asc' },
    },
  };
}

function planFor(params: {
  subject: Subject;
  request: ActionRequest;
  local: LocalState;
}): DispatchOutcome {
  const { subject, request, local } = params;
  const { component } = subject.target;

  switch (component.type) {
    case 'button':
      return {
        ok: true,
        plan: {
          slot: subject.id,
          component: subject.target.authoredId,
          action: component.action,
        },
      };
    case 'form':
      return planForm({ subject, form: component, request, local });
    case 'choice':
      return planChoice({ subject, choice: component, request, local });
    case 'table':
      return planTable({ subject, table: component, request });
    default:
      return refused({ reason: 'not_interactive', slot: subject.id });
  }
}

/** The gesture of a `confirm`: what it holds is sent, and what it holds is a component of the index. */
function planConfirm(params: {
  index: ViewIndex;
  subject: Subject;
  request: ActionRequest;
  local: LocalState;
}): DispatchOutcome {
  const { index, subject, request, local } = params;
  const { component } = subject.target;

  if (component.type !== 'confirm') {
    return refused({ reason: 'not_interactive', slot: subject.id });
  }

  const id = component.child.id;
  const target = index.targets.get(id);

  return target
    ? planFor({ subject: { id, target }, request, local })
    : { ok: false, reason: 'unknown_component' };
}

/**
 * What a gesture on a component comes to. A component a `confirm` holds, a `confirm` and a
 * `danger` button outside one are sent only by the confirming gesture (`viaConfirm`), which sends
 * what the `confirm` holds. Nothing here touches the port or any state: it is the decision, so a
 * refusal leaves everything as it was.
 */
export function planDispatch(params: {
  index: ViewIndex;
  request: ActionRequest;
  local: LocalState;
  viaConfirm: boolean;
}): DispatchOutcome {
  const { index, request, local, viaConfirm } = params;
  const target = index.targets.get(request.id);

  if (target === undefined) return { ok: false, reason: 'unknown_component' };

  const subject = { id: request.id, target };

  if (viaConfirm) return planConfirm({ index, subject, request, local });

  const { component } = target;
  const ungated = target.gatedBy === undefined && component.type !== 'confirm';
  const dangerous = component.type === 'button' && component.style === 'danger';

  if (!ungated || dangerous) {
    const held = component.type === 'confirm' ? component.child.id : request.id;

    return refused({ reason: 'confirm_required', slot: held });
  }

  return planFor({ subject, request, local });
}
