/** Test-only: the committed fixture of a conversation with a tree and agent channels in the earlier form. */
export const EVENT_FORM_FIXTURE = { version: 2, name: 'event-form-agents' };

/** Test-only: what the chain reports when only the item model step moves a conversation read as version 2. */
export const ITEM_STEP_UPGRADE = { from: 2, to: 3, steps: 1, current: true };
