import { now } from '@sheavly/core/clock/clock.helper';
import type { ApprovalId } from '@sheavly/protocol/approval/approval.types';
import type { CallId } from '@sheavly/protocol/message/message.types';

/**
 * How long each tool call waited for the user's answer, as this terminal saw it: from the moment
 * it was shown the approval to the moment the answer left (or the approval was gone). The loop's
 * `durationMs` of a step runs from the call's start to its result and so counts that wait; the
 * stream carries no stamp for when the tool began to run, so the step's time is drawn without
 * what this holds. Local clock, so a wait is a little longer than the backend's by the delivery.
 */
export class ApprovalWaits {
  /** Approvals shown and not settled, with when each was shown. */
  readonly #open = new Map<ApprovalId, { callId: CallId; since: number }>();
  /** The settled waits of calls whose result has not come, summed per call. */
  readonly #waited = new Map<CallId, number>();

  /** An approval of call `callId` is now on the screen; one told again keeps its first time. */
  asked(params: { id: ApprovalId; callId: CallId }): void {
    if (!this.#open.has(params.id)) {
      this.#open.set(params.id, { callId: params.callId, since: now() });
    }
  }

  /** The approval was answered, here or elsewhere, or given up; the first word on it counts. */
  settled(id: ApprovalId): void {
    const open = this.#open.get(id);

    if (open === undefined) return;

    this.#open.delete(id);
    this.#waited.set(open.callId, this.#waitedBy(open.callId) + (now() - open.since));
  }

  /**
   * The milliseconds call `callId` waited for approval, forgotten as it is told: its result has
   * come, so an approval of it still open is over and counts up to now.
   */
  take(callId: CallId): number {
    for (const [id, open] of this.#open) {
      if (open.callId === callId) this.settled(id);
    }

    const waited = this.#waitedBy(callId);

    this.#waited.delete(callId);

    return waited;
  }

  #waitedBy(callId: CallId): number {
    return this.#waited.get(callId) ?? 0;
  }
}
