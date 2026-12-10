import { FORMAT_VERSION } from '../conversation-format/format-steps.helper.js';

/** Test-only: the committed fixture of a conversation with a tree and agent channels in the earlier form. */
export const EVENT_FORM_FIXTURE = { version: 2, name: 'event-form-agents' };

/**
 * Test-only: what the chain reports for a conversation read as version 2 whose only step with work
 * is the item model step; the index step after it finds its work done and moves the version on.
 */
export const ITEM_STEP_UPGRADE = { from: 2, to: FORMAT_VERSION, steps: 2, current: true };
