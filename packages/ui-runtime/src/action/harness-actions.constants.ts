/**
 * The closed table of the actions a view owned by the harness may name: the only calls a runtime
 * ever hands to `ActionPort.harness`. A name outside it is refused before the port is touched, so
 * a harness view cannot reach anything the table does not list.
 */
export const HARNESS_ACTIONS = ['answer-approval', 'cancel-node', 'message-node', 'stop'] as const;
