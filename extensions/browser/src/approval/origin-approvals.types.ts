import type {
  ApprovalRequester,
  ExtensionApprovalRequest,
} from '@sheavly/extension/run-services/run-services.types';
import type { AddressClass, BrowserOrigin, UrlRefusal } from '../url-policy/url-policy.types.js';

/** The id of the tool call a visit belongs to, as the approvals service takes it. */
export type VisitCallId = ExtensionApprovalRequest['callId'];

/** Why a visit is refused: the URL policy's codes, or the user's answer, or nobody to answer. */
export type VisitRefusal =
  UrlRefusal | 'approval-denied' | 'approval-unavailable' | 'third-party-blocked';

/** What may be visited, and the address to visit; or why not, as a fixed code that holds no URL. */
export type VisitDecision =
  | { allowed: true; origin: BrowserOrigin; url: string; scope: AddressClass }
  | { allowed: false; reason: VisitRefusal };

/** A browser tool, as the user reads it in a question. */
export type BrowserToolName =
  | 'browser_open'
  | 'browser_navigate'
  | 'browser_snapshot'
  | 'browser_screenshot'
  | 'browser_click'
  | 'browser_type'
  | 'browser_resize'
  | 'browser_pointer'
  | 'browser_keyboard'
  | 'browser_select'
  | 'browser_touch'
  | 'browser_history'
  | 'browser_console'
  | 'browser_extract_text'
  | 'browser_close';

/** One wish to visit a URL, by one tool call. */
export type VisitRequest = {
  url: unknown;
  tool: BrowserToolName;
  callId: VisitCallId;
  /** Aborts the wait for an answer when the tool call is cancelled. */
  signal: AbortSignal;
  /**
   * How far whoever asks may reach: `loopback` when the agent itself goes to the address (the
   * default), the initiator's for a navigation a page or a redirect leads to.
   */
  reach?: AddressClass | undefined;
  /**
   * The origins the user allowed once during this call, kept by whoever runs the call and dropped
   * with it. A call reaches the gate more than once for one visit, and must be asked only once.
   */
  approvedOnce?: Set<BrowserOrigin> | undefined;
  /**
   * The address is the one the agent itself named (see `GuardRequest`). With no question asked
   * this is the only visit that makes an origin count as the page itself in strict mode.
   */
  named?: boolean | undefined;
};

/**
 * What the user answered, which holds for every agent of the conversation: the origins allowed for
 * the session and the ones refused. What an agent itself visited is not here: each browser keeps
 * its own.
 */
export type UserAnswers = {
  approved: Set<BrowserOrigin>;
  denied: Set<BrowserOrigin>;
};

/** What the approval gate is built from. */
export type OriginApprovalsOptions = {
  approvals: ApprovalRequester;
  /**
   * Ask the user before the first visit to an origin. When off nobody is asked, whatever the
   * route (a tool, a click, a redirect, a page's own navigation) and whether or not anyone could
   * answer: the URL policy and the block list decide alone.
   */
  ask: boolean;
  /** Canonical origins (`parseOriginList`) that are never visited. */
  blockedOrigins: readonly BrowserOrigin[];
  /** Canonical origins that need no question. They never override the URL policy. */
  allowedOrigins: readonly BrowserOrigin[];
  /** How long to wait for an answer before the visit is refused. */
  timeoutMs: number;
  /** Told of an approvals service that failed; the visit is refused and the run goes on. */
  onProblem: (caughtError: unknown) => void;
};
