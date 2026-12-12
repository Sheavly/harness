import type { ComponentId } from '@sheavly/protocol/view/view.types';
import { slotKey } from '../runtime/runtime-slot-key.utils.js';
import type { ViewRef } from '../runtime/runtime.types.js';
import {
  ACTION_NOT_AVAILABLE_MESSAGE,
  IDLE_ACTION_STATE,
  MAX_PENDING_ACTIONS,
  NO_FIELD_ERRORS,
} from './action.constants.js';
import { failureOf } from './action-failure.utils.js';
import { ActionStateStore } from './action-state.service.js';
import { errorState } from './action-state.utils.js';
import type {
  ActionRequest,
  ActionState,
  DispatchRefusal,
  DispatchResult,
  ViewActions,
} from './action.types.js';
import { callFor } from './dispatch-call.utils.js';
import type {
  ActionSlot,
  DispatcherParams,
  DispatchFailure,
  DispatchOutcome,
  DispatchPlan,
  HeldView,
} from './dispatch.types.js';
import { planDispatch } from './dispatch-plan.utils.js';

/**
 * Sends the actions of the held views and keeps what each component's action is doing. A gesture
 * is decided first (`planDispatch`: nothing is touched when it is refused), then routed by the
 * owner the host stamped on the view (`callFor`), and only then does the component turn
 * `pending`. A component has one action in flight and the runtime at most `MAX_PENDING_ACTIONS`;
 * a second gesture meanwhile is refused, so a double click sends once. The port's answer sets the
 * state: nothing after success, and after a failure only the fixed messages, never the server's own
 * text. A request that ends however it ends gives its slot back and never leaves its component
 * pending; one still in flight for a component that is gone keeps its slot until it settles. The
 * runtime's `close()` aborts what is in flight and publishes nothing more. The package has no
 * timers: the port owns any deadline, and a port that never settles holds its slot.
 */
export class ActionDispatcherService implements ViewActions {
  readonly #params: DispatcherParams;
  readonly #states: ActionStateStore;
  readonly #abort = new AbortController();
  /** The slots with a request in flight, until it settles: a component that is gone still counts. */
  readonly #sending = new Set<string>();
  #inFlight = 0;
  #closed = false;

  constructor(params: DispatcherParams) {
    this.#params = params;
    this.#states = new ActionStateStore(params.onThrow);
  }

  dispatch(request: ActionRequest): Promise<DispatchResult> {
    return this.#send({ request, viaConfirm: false });
  }

  confirm(request: ActionRequest): Promise<DispatchResult> {
    return this.#send({ request, viaConfirm: true });
  }

  state(params: ActionSlot): ActionState {
    return this.#states.read({ view: params.view, id: this.#slotOf(params) });
  }

  subscribe(params: ActionSlot & { listener: () => void }): () => void {
    return this.#states.subscribe({
      view: params.view,
      id: this.#slotOf(params),
      listener: params.listener,
    });
  }

  /**
   * Whether the component's own action is in flight: the local state is then not edited, and a
   * second gesture is refused. It holds until the request settles, also when the component was
   * removed and put back meanwhile (its state was dropped, its request was not).
   */
  isPending(slot: ActionSlot): boolean {
    return this.#states.isPending(slot) || this.#sending.has(slotKey(slot));
  }

  /** Stops showing what was said about a field once the user edited it. */
  clearFieldError(params: ActionSlot & { field: string }): void {
    this.#states.clearFieldError(params);
  }

  /**
   * Drops the state of what the views no longer hold: a removed view loses all of it, and a view
   * that was put or patched keeps the state of the components it still has as the kind they were.
   * A request still in flight for a component that is gone finishes, shows its answer nowhere and
   * holds its slot until then.
   */
  reconcile(params: { touched: readonly ViewRef[]; removed: readonly ViewRef[] }): void {
    for (const view of params.removed) this.#states.dropWhere({ view, keep: () => false });

    for (const view of params.touched) {
      const index = this.#params.lookup(view)?.index;

      this.#states.dropWhere({
        view,
        keep: (id, kind) => index?.targets.get(id)?.component.type === kind,
      });
    }
  }

  /** Aborts what is in flight and drops every listener and state. */
  close(): void {
    this.#closed = true;
    this.#abort.abort();
    this.#states.close();
  }

  async #send(params: { request: ActionRequest; viaConfirm: boolean }): Promise<DispatchResult> {
    const { request, viaConfirm } = params;

    if (this.#closed) return { sent: false, reason: 'closed' };

    const held = this.#params.lookup(request.view);

    if (held === undefined) return this.#refuse({ reason: 'unknown_component' });

    const outcome = planDispatch({
      index: held.index,
      request,
      local: this.#params.local,
      viaConfirm,
    });
    const slot = outcome.ok ? outcome.plan.slot : outcome.slot;

    if (slot !== undefined && this.isPending({ view: request.view, id: slot })) {
      return this.#refuse({ reason: 'pending' });
    }

    if (!outcome.ok) return this.#refuseOutcome({ view: request.view, outcome });

    return this.#start({ view: request.view, held, plan: outcome.plan });
  }

  async #start(params: {
    view: ViewRef;
    held: HeldView;
    plan: DispatchPlan;
  }): Promise<DispatchResult> {
    const { view, held, plan } = params;
    const { port } = this.#params;
    const slot = { view, id: plan.slot };

    if (port === undefined) {
      this.#write({
        ...slot,
        state: errorState({ error: ACTION_NOT_AVAILABLE_MESSAGE, fieldErrors: NO_FIELD_ERRORS }),
      });

      return this.#refuse({ reason: 'no_port' });
    }

    const call = callFor({ held, plan, port, signal: this.#abort.signal });

    if (!call.ok) {
      return this.#refuseOutcome({
        view,
        outcome: {
          ok: false,
          reason: call.reason,
          slot: plan.slot,
          ...(call.error !== undefined && { error: call.error }),
        },
      });
    }

    if (this.#inFlight >= MAX_PENDING_ACTIONS) return this.#refuse({ reason: 'busy' });

    const pending: ActionState = { status: 'pending', fieldErrors: NO_FIELD_ERRORS };
    let failure: DispatchFailure | undefined;

    const key = slotKey(slot);

    this.#inFlight += 1;
    this.#sending.add(key);
    this.#write({ ...slot, state: pending });

    try {
      failure = await this.#attempt({ run: call.run, fieldNames: plan.fieldNames });
    } finally {
      // Before anyone is told the answer: a listener that sends again finds the slot free.
      this.#inFlight -= 1;
      this.#sending.delete(key);
    }

    try {
      return this.#finish({ slot, plan, pending, failure });
    } finally {
      // However the request ended, the component is not left pending by a request that is over.
      if (this.#states.holds({ ...slot, state: pending })) {
        this.#write({ ...slot, state: IDLE_ACTION_STATE });
      }
    }
  }

  /** Runs the call; a port that throws at once or rejects is a failure, never a throw. */
  async #attempt(params: {
    run: () => Promise<unknown>;
    fieldNames: readonly string[] | undefined;
  }): Promise<DispatchFailure | undefined> {
    try {
      await params.run();

      return undefined;
    } catch (caughtError) {
      return failureOf({ thrown: caughtError, fieldNames: params.fieldNames });
    }
  }

  #finish(params: {
    slot: ActionSlot;
    plan: DispatchPlan;
    pending: ActionState;
    failure: DispatchFailure | undefined;
  }): DispatchResult {
    const { slot, plan, pending, failure } = params;

    if (this.#closed) return { sent: false, reason: 'closed' };

    if (failure) this.#count('failed');

    if (failure?.unreadable) {
      this.#params.onThrow({ kind: 'errors', thrown: failure.unreadable.thrown });
    }

    // Only the request that set the state may clear it: the component may be gone, or sent again.
    if (this.#states.holds({ ...slot, state: pending })) {
      if (failure) {
        this.#write({
          ...slot,
          state: errorState({
            ...(Object.keys(failure.fieldErrors).length === 0 && { error: failure.message }),
            fieldErrors: failure.fieldErrors,
          }),
        });
      } else {
        this.#settleDelivered({ slot, plan });
      }
    }

    return failure
      ? { sent: true, outcome: 'failed', error: failure.message }
      : { sent: true, outcome: 'ok' };
  }

  /**
   * A request that went through: the component is idle again, and what the user typed into it is
   * forgotten (the extension owns what the view shows now). The values are reset BEFORE anyone is
   * told it is idle, so a listener that sends the form again inside that notification sends the
   * fresh values and not the ones just delivered; the state is forgotten first, quietly, because a
   * component that is sending is not reset.
   */
  #settleDelivered(params: { slot: ActionSlot; plan: DispatchPlan }): void {
    const { slot, plan } = params;

    this.#write({ ...slot, state: IDLE_ACTION_STATE, quiet: true });

    if (plan.forgets) this.#params.local.reset({ view: slot.view, id: plan.forgets });

    this.#states.announce(slot);
  }

  /** The runtime's counter must never turn a dispatch into a rejection: a throw is counted instead. */
  #count(kind: 'refused' | 'failed'): void {
    try {
      this.#params.count(kind);
    } catch (caughtError) {
      this.#params.onThrow({ kind: 'errors', thrown: caughtError });
    }
  }

  #refuse(params: { reason: DispatchRefusal }): DispatchResult {
    this.#count('refused');

    return { sent: false, reason: params.reason };
  }

  /** A refusal that says something about the component shows it there, as the fixed messages. */
  #refuseOutcome(params: {
    view: ViewRef;
    outcome: Extract<DispatchOutcome, { ok: false }>;
  }): DispatchResult {
    const { view, outcome } = params;
    const { slot, error, fieldErrors } = outcome;

    if (slot !== undefined && (error !== undefined || fieldErrors !== undefined)) {
      this.#write({
        view,
        id: slot,
        state: errorState({
          ...(error !== undefined && { error }),
          fieldErrors: fieldErrors ?? NO_FIELD_ERRORS,
        }),
      });
    }

    return this.#refuse({ reason: outcome.reason });
  }

  /** The component whose state a gesture on `id` shows: a `confirm` shows that of what it holds. */
  #slotOf(params: ActionSlot): ComponentId {
    const component = this.#params.lookup(params.view)?.index.targets.get(params.id)?.component;

    return component?.type === 'confirm' ? component.child.id : params.id;
  }

  /** Writes a state for a component, as the kind of component it is now. */
  #write(params: ActionSlot & { state: ActionState; quiet?: boolean }): void {
    const { view, id, state, quiet } = params;
    const kind = this.#params.lookup(view)?.index.targets.get(id)?.component.type ?? '';

    this.#states.write({ view, id, state, kind, ...(quiet !== undefined && { quiet }) });
  }
}
