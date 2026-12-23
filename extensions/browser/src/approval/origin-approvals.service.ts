import { keepsFit } from '@sheavly/extension/approval/approval-keeps.utils';
import { BLANK_PAGE } from '../url-policy/url-policy.constants.js';
import type { BrowserOrigin } from '../url-policy/url-policy.types.js';
import { decideUrl } from '../url-policy/url-policy.utils.js';
import { NEW_ORIGIN_REASON } from './origin-approvals.constants.js';
import type {
  BrowserToolName,
  OriginApprovalsOptions,
  VisitCallId,
  VisitDecision,
  VisitRequest,
} from './origin-approvals.types.js';

/** What the user said about an origin, or that nobody could say. */
type Answer = 'approve' | 'allow_session' | 'denied' | 'unavailable';

/** One question that is out, the visits waiting on it, and how to withdraw it. */
type Asking = {
  answer: Promise<Answer>;
  waiters: number;
  withdraw: AbortController;
};

/** Resolves when `signal` aborts, so a wait that never ends can be given up on. */
function aborted(signal: AbortSignal): Promise<'aborted'> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve('aborted');

      return;
    }

    signal.addEventListener('abort', () => resolve('aborted'), { once: true });
  });
}

/**
 * The gate every visit goes through, in this order: the URL policy (a blocked URL is refused and
 * nobody is asked), what this session already decided about the origin (an approved one is not
 * asked twice, a denied one stays refused), the allowed origins from the settings, and then the
 * question. It fails closed: with nobody to answer, an answer that is not a clear yes, an
 * approvals service that throws or never answers, the visit is refused.
 *
 * One gate serves one session, so what the user allowed or denied lasts as long as the session
 * does. The question names the origin and the tool and nothing from the page or the URL's path
 * and query. Visits to one new origin that arrive together share one question.
 */
export class OriginApprovals {
  private readonly approved = new Set<BrowserOrigin>();
  private readonly denied = new Set<BrowserOrigin>();
  private readonly asking = new Map<BrowserOrigin, Asking>();
  private readonly blocked: readonly BrowserOrigin[];
  private readonly allowed: ReadonlySet<BrowserOrigin>;

  constructor(private readonly options: OriginApprovalsOptions) {
    this.blocked = [...options.blockedOrigins];
    this.allowed = new Set(options.allowedOrigins);
  }

  /** Decides one visit. Visit the `url` of an allowed answer, never the string that was given. */
  async check(request: VisitRequest): Promise<VisitDecision> {
    const { url, tool, callId, signal } = request;
    const decision = decideUrl({ url, blockedOrigins: this.blocked });

    if (!decision.allowed) {
      return decision;
    }

    const { origin } = decision;

    if (this.denied.has(origin)) {
      return { allowed: false, reason: 'approval-denied' };
    }

    if (origin === BLANK_PAGE || this.approved.has(origin) || this.allowed.has(origin)) {
      return decision;
    }

    if (!this.options.approvals.canAsk) {
      return { allowed: false, reason: 'approval-unavailable' };
    }

    const answer = await this.waitForAnswer({ origin, tool, callId, signal });

    if (answer === 'approve' || answer === 'allow_session') {
      return decision;
    }

    return {
      allowed: false,
      reason: answer === 'denied' ? 'approval-denied' : 'approval-unavailable',
    };
  }

  private async waitForAnswer(params: {
    origin: BrowserOrigin;
    tool: BrowserToolName;
    callId: VisitCallId;
    signal: AbortSignal;
  }): Promise<Answer> {
    const { origin, signal } = params;
    const asking = this.asking.get(origin) ?? this.startAsking(params);

    asking.waiters += 1;

    try {
      const first = await Promise.race([asking.answer, aborted(signal)]);

      return first === 'aborted' ? 'unavailable' : first;
    } finally {
      asking.waiters -= 1;

      // A question nobody waits for any more is withdrawn, so it does not stay on the user's screen.
      if (asking.waiters === 0) {
        asking.withdraw.abort();
      }
    }
  }

  private startAsking(params: {
    origin: BrowserOrigin;
    tool: BrowserToolName;
    callId: VisitCallId;
  }): Asking {
    const { origin } = params;
    const withdraw = new AbortController();
    const asking: Asking = {
      waiters: 0,
      withdraw,
      answer: this.ask({ ...params, signal: withdraw.signal }).finally(() => {
        this.asking.delete(origin);
      }),
    };

    this.asking.set(origin, asking);

    return asking;
  }

  /** Asks the user and remembers an answer that lasts the session. Never throws. */
  private async ask(params: {
    origin: BrowserOrigin;
    tool: BrowserToolName;
    callId: VisitCallId;
    signal: AbortSignal;
  }): Promise<Answer> {
    const { origin, tool, callId } = params;
    const limit = AbortSignal.timeout(this.options.timeoutMs);
    const signal = AbortSignal.any([params.signal, limit]);
    const keeps = keepsFit([origin]) ? [origin] : undefined;

    try {
      const question = this.options.approvals.request({
        callId,
        command: `${tool}: visit ${origin}`,
        concerns: [{ argument: origin, reason: NEW_ORIGIN_REASON }],
        options: keeps ? ['approve', 'allow_session', 'skip'] : ['approve', 'skip'],
        ...(keeps && { keeps }),
        signal,
      });
      // A service that ignores the signal and never answers must not hold the visit forever.
      const response = await Promise.race([question, aborted(signal)]);

      if (response === 'aborted') {
        return 'unavailable';
      }

      return this.remember({ origin, decision: response.decision });
    } catch (caughtError) {
      if (!signal.aborted) {
        this.options.onProblem(caughtError);
      }

      return 'unavailable';
    }
  }

  /** Keeps what lasts the session: a yes for the session, and any answer that is not a yes. */
  private remember(params: { origin: BrowserOrigin; decision: string }): Answer {
    const { origin, decision } = params;

    if (decision === 'approve') {
      return 'approve';
    }

    if (decision === 'allow_session') {
      this.approved.add(origin);

      return 'allow_session';
    }

    this.denied.add(origin);

    return 'denied';
  }
}
