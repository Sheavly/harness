import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type {
  ApprovalRequester,
  ExtensionApprovalRequest,
} from '@sheavly/extension/run-services/run-services.types';
import { openOriginApprovals } from '../approval/origin-approvals.helper.js';
import type { VisitRequest } from '../approval/origin-approvals.types.js';
import type { BrowserSettings } from '../settings/browser-settings.types.js';

type Answer = Awaited<ReturnType<ApprovalRequester['request']>>;

/** A stand-in for the user: what it was asked, and what it answers. */
type FakeApprovals = {
  approvals: ApprovalRequester;
  /** Every request, in order. */
  requests: ExtensionApprovalRequest[];
};

/**
 * An approvals service that answers with `answer` and records what it was asked. `canAsk` is
 * what a run with or without a UI reports. The answer may be slow, never come, or throw.
 */
export function fakeApprovals(params: {
  answer: (request: ExtensionApprovalRequest) => Answer | Promise<Answer>;
  canAsk?: boolean;
}): FakeApprovals {
  const requests: ExtensionApprovalRequest[] = [];
  const approvals: ApprovalRequester = {
    canAsk: params.canAsk ?? true,
    request: async (request) => {
      requests.push(request);

      return params.answer(request);
    },
  };

  return { approvals, requests };
}

/** An answer that is a plain decision. */
export function decision(name: 'approve' | 'allow_session' | 'always_allow' | 'skip'): Answer {
  return { decision: name };
}

/** The id of a tool call in a test. */
export function testCallId(name = 'call-1'): ExtensionApprovalRequest['callId'] {
  return callIdSchema.parse(name);
}

/** The settings as the manifest defaults them, with what a test changes. */
function testSettings(overrides: Partial<BrowserSettings> = {}): BrowserSettings {
  return {
    headless: true,
    askBeforeVisit: true,
    allowedOrigins: [],
    blockedOrigins: [],
    blockThirdPartyRequests: false,
    executablePath: '',
    maxPageBytes: 50000,
    maxScreenshotBytes: 1000000,
    maxPages: 1,
    actionTimeoutMs: 15000,
    ...overrides,
  };
}

/**
 * A gate over a fake approvals service, with the settings' defaults and the origin lists a test
 * gives. `visit` is one tool call's wish to visit a URL.
 */
export function openTestGate(params: {
  answer: (request: ExtensionApprovalRequest) => Answer | Promise<Answer>;
  canAsk?: boolean;
  timeoutMs?: number;
  allowed?: readonly string[];
  blocked?: readonly string[];
  blockThirdParty?: boolean;
  /** Whether the gate asks; a test of what asking does leaves it on, as the tests always did. */
  ask?: boolean;
}) {
  const fake = fakeApprovals({ answer: params.answer, canAsk: params.canAsk ?? true });
  const problems: unknown[] = [];
  const settings = testSettings({
    askBeforeVisit: params.ask ?? true,
    allowedOrigins: params.allowed ?? [],
    blockedOrigins: params.blocked ?? [],
    blockThirdPartyRequests: params.blockThirdParty ?? false,
  });
  const gate = openOriginApprovals({
    settings,
    approvals: fake.approvals,
    onProblem: (caughtError) => problems.push(caughtError),
    timeoutMs: params.timeoutMs ?? 1000,
  });
  const visit = (url: unknown, extra: Partial<VisitRequest> = {}) =>
    gate.check({
      url,
      tool: 'browser_open',
      callId: testCallId(),
      signal: new AbortController().signal,
      ...extra,
    });

  return { gate, settings, requests: fake.requests, problems, visit };
}
