import type { ApprovalRequester } from '@sheavly/extension/run-services/run-services.types';
import type { BrowserSettings } from '../settings/browser-settings.types.js';
import type { BrowserOrigin } from '../url-policy/url-policy.types.js';
import { parseOriginList } from '../url-policy/url-policy.utils.js';
import { APPROVAL_TIMEOUT_MS } from './origin-approvals.constants.js';
import { InvalidOriginSettingError } from './origin-approvals.errors.js';
import { OriginApprovals } from './origin-approvals.service.js';

/** The canonical origins of a setting; entries that are not origins are reported, not guessed at. */
function readOrigins(params: {
  setting: string;
  entries: readonly string[];
  onProblem: (caughtError: unknown) => void;
}): readonly BrowserOrigin[] {
  const { setting, entries, onProblem } = params;
  const { origins, rejected } = parseOriginList(entries);

  if (rejected > 0) {
    onProblem(new InvalidOriginSettingError({ setting, rejected }));
  }

  return origins;
}

/**
 * The approval gate of one session, built from the user's settings: the block list and the
 * allowed origins are read once, here, and the gate works from that copy.
 */
export function openOriginApprovals(params: {
  approvals: ApprovalRequester;
  settings: BrowserSettings;
  onProblem: (caughtError: unknown) => void;
  timeoutMs?: number;
}): OriginApprovals {
  const { approvals, settings, onProblem, timeoutMs = APPROVAL_TIMEOUT_MS } = params;

  return new OriginApprovals({
    approvals,
    onProblem,
    timeoutMs,
    ask: settings.askBeforeVisit,
    blockedOrigins: readOrigins({
      setting: 'browser.blocked-origins',
      entries: settings.blockedOrigins,
      onProblem,
    }),
    allowedOrigins: readOrigins({
      setting: 'browser.allowed-origins',
      entries: settings.allowedOrigins,
      onProblem,
    }),
  });
}
