/** The action reference the view builders give a component unless a test says another. */
export const SAVE_ACTION = { name: 'save' } as const;

/** An action reference with a payload, to see the payload reach the port. */
export const KEEP_ACTION = { name: 'save', payload: { keep: 1 } } as const;
