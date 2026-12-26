import type { OriginApprovals } from '../approval/origin-approvals.service.js';
import type { VisitDecision, VisitRequest } from '../approval/origin-approvals.types.js';
import type { GuardRequest, GuardVerdict } from '../driver/browser-driver.types.js';
import type { ActionContext } from './browser-sessions.types.js';

/**
 * What decides one request of the browser. A navigation inside a tool call may ask the user about
 * a new origin, for that call; one the page starts on its own never asks. A script, image or fetch
 * is held to the URL policy and the block list, and never asked about. With `strict` (the setting
 * `browser.block-third-party-requests`) everything but the page itself must also be for the
 * page's own origin, an origin allowed for the session or an allowed origin, and nothing in strict
 * mode asks anyone: a frame's document is judged like a script, since the question is for the
 * page the agent chose.
 */
export async function decideRequest(params: {
  gate: OriginApprovals;
  strict: boolean;
  /** The tool call that is running, if one is, with what it was allowed once. */
  call: (ActionContext & Pick<VisitRequest, 'approvedOnce'>) | undefined;
  request: GuardRequest;
}): Promise<VisitDecision> {
  const { gate, strict, call, request } = params;
  // A request that says nothing of who made it is a public page's: it reaches the least.
  const reach = request.reach ?? 'public';

  if (strict && request.kind !== 'navigation') {
    return gate.checkFirstParty({ url: request.url, top: request.top, reach });
  }

  if (request.kind === 'subresource') {
    return gate.checkSubresource({ url: request.url, reach });
  }

  if (!call) {
    return gate.checkKnown({ url: request.url, reach });
  }

  return gate.check({
    url: request.url,
    tool: call.tool,
    callId: call.callId,
    signal: call.signal,
    approvedOnce: call.approvedOnce,
    reach,
    named: request.named,
  });
}

/** The driver's answer for a decision: where to go, or no, with no reason the page could read. */
export function verdictOf(decision: VisitDecision): GuardVerdict {
  return decision.allowed
    ? { allowed: true, url: decision.url, scope: decision.scope }
    : { allowed: false };
}
