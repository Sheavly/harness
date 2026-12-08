import type { FormatVersion } from '@sheavly/core/store/format.types';
import { DETECTION_RULES } from './format-chain.constants.js';
import type { DetectionRule, FormatEvidence } from './format-upgrade.types.js';

/**
 * The version of a conversation that has no version file. It is the form of the first rule that
 * matches, and `latest` when none does: when the evidence is ambiguous the lower version is
 * inferred and its steps are run again, which is safe because every step is idempotent. Pure, and
 * the only place an unversioned conversation is judged.
 */
export function detectFormat(params: {
  evidence: FormatEvidence;
  latest: FormatVersion;
  rules?: readonly DetectionRule[];
}): FormatVersion {
  const { evidence, latest, rules = DETECTION_RULES } = params;

  return rules.find((rule) => rule.matches(evidence))?.version ?? latest;
}
