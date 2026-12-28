import { keepsFit } from '@sheavly/extension/approval/approval-keeps.utils';
import type { ExtensionApprovalRequest } from '@sheavly/extension/run-services/run-services.types';
import { BLANK_PAGE } from '../url-policy/url-policy.constants.js';
import type { AddressClass, BrowserOrigin } from '../url-policy/url-policy.types.js';
import { decideUrl } from '../url-policy/url-policy.utils.js';
import { NEW_ORIGIN_REASON } from './origin-approvals.constants.js';
import type {
  BrowserToolName,
  OriginApprovalsOptions,
  UserAnswers,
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
 * What the user allowed or denied lasts as long as the conversation does, and holds for every
 * agent (the gates `forAgent` makes share it); what an agent visited itself is its own. The question names the origin and the tool and nothing from the page or the URL's path
 * and query. Visits to one new origin that arrive together share one question.
 */
export class OriginApprovals {
  private readonly approved: Set<BrowserOrigin>;
  private readonly denied: Set<BrowserOrigin>;
  /** The origins this gate's agent named when nobody was asked: its own, never another agent's. */
  private readonly visited = new Set<BrowserOrigin>();
  private readonly asking = new Map<BrowserOrigin, Asking>();
  private readonly blocked: readonly BrowserOrigin[];
  private readonly allowed: ReadonlySet<BrowserOrigin>;

  /**
   * `answers` are the user's, shared by the gates of all agents (`forAgent`); `session` is the
   * agent a question is for, so the user is told who asks.
   */
  constructor(
    private readonly options: OriginApprovalsOptions,
    answers: UserAnswers = { approved: new Set(), denied: new Set() },
    private readonly session?: ExtensionApprovalRequest['sessionId'],
  ) {
    this.blocked = [...options.blockedOrigins];
    this.allowed = new Set(options.allowedOrigins);
    this.approved = answers.approved;
    this.denied = answers.denied;
  }

  /**
   * The gate of one agent's browser: the same lists and the same answers of the user, but what the
   * agent visited and the questions it asks are its own, and a question is attributed to `session`.
   */
  forAgent(session: ExtensionApprovalRequest['sessionId']): OriginApprovals {
    return new OriginApprovals(
      this.options,
      { approved: this.approved, denied: this.denied },
      session,
    );
  }

  /** Decides one visit. Visit the `url` of an allowed answer, never the string that was given. */
  async check(request: VisitRequest): Promise<VisitDecision> {
    const { url, tool, callId, signal } = request;
    const decision = decideUrl({
      url,
      blockedOrigins: this.blocked,
      ...(request.reach && { reach: request.reach }),
    });

    if (!decision.allowed) {
      return decision;
    }

    const { origin } = decision;

    if (!this.options.ask) {
      // Nobody is asked. An address the agent itself named counts as the page itself for strict
      // mode (a page may load from it), as an origin the user allowed for the session would. What
      // a page navigated to, or a redirect led to, is not the agent's choice and marks nothing.
      if (request.named) {
        this.visited.add(origin);
      }

      return decision;
    }

    if (this.denied.has(origin)) {
      return { allowed: false, reason: 'approval-denied' };
    }

    if (origin === BLANK_PAGE || this.approved.has(origin) || this.allowed.has(origin)) {
      return decision;
    }

    if (request.approvedOnce?.has(origin)) {
      return decision;
    }

    if (!this.options.approvals.canAsk) {
      return { allowed: false, reason: 'approval-unavailable' };
    }

    const answer = await this.waitForAnswer({ origin, tool, callId, signal });

    if (answer === 'approve') {
      request.approvedOnce?.add(origin);

      return decision;
    }

    if (answer === 'allow_session') {
      return decision;
    }

    return {
      allowed: false,
      reason: answer === 'denied' ? 'approval-denied' : 'approval-unavailable',
    };
  }

  /**
   * A request a page makes for something it shows or runs (a script, an image, a fetch): the URL
   * policy and the block list decide, and nobody is asked, since a page may need many hosts and
   * a page could otherwise fill the user's screen with questions. The page was itself allowed.
   */
  checkSubresource(params: { url: unknown; reach: AddressClass }): VisitDecision {
    return decideUrl({ ...params, blockedOrigins: this.blocked });
  }

  /**
   * Strict mode: a request a page makes for something it loads is for the page's own origin, an
   * origin the user allowed for this session, or an allowed origin, or it is refused, and nobody is
   * asked. The origins are compared whole (scheme, host and port equal): there is no list of public
   * suffixes here, so a subdomain, a CDN or another port of the page's own site is another origin.
   * The URL policy and the block list decide first, so a refused address stays refused, and an
   * address in both lists is blocked. `top` is the address of the page that made the request.
   */
  checkFirstParty(params: { url: unknown; top: unknown; reach: AddressClass }): VisitDecision {
    const decision = decideUrl({
      url: params.url,
      blockedOrigins: this.blocked,
      reach: params.reach,
    });

    if (!decision.allowed) {
      return decision;
    }

    const page = decideUrl({ url: params.top, blockedOrigins: [] });
    const own = page.allowed && page.origin === decision.origin;

    if (
      own ||
      decision.origin === BLANK_PAGE ||
      this.visited.has(decision.origin) ||
      this.approved.has(decision.origin) ||
      this.allowed.has(decision.origin)
    ) {
      return decision;
    }

    return { allowed: false, reason: 'third-party-blocked' };
  }

  /**
   * A navigation the page started when no tool call is running (a timer, a script): allowed only
   * for an origin that is already known, never asked about, since no call is there to ask for.
   */
  checkKnown(params: { url: unknown; reach: AddressClass }): VisitDecision {
    const decision = decideUrl({ ...params, blockedOrigins: this.blocked });

    if (!decision.allowed || !this.options.ask) {
      return decision;
    }

    const known =
      decision.origin === BLANK_PAGE ||
      this.approved.has(decision.origin) ||
      this.allowed.has(decision.origin);

    if (this.denied.has(decision.origin)) {
      return { allowed: false, reason: 'approval-denied' };
    }

    return known ? decision : { allowed: false, reason: 'approval-unavailable' };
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
        sessionId: this.session,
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
