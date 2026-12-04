import type { z } from 'zod';

/** What a handler is given: the request body its action's schema parsed, and a signal to stop on. */
export type ActionHandlerParams = {
  /** The body as the action's `request` schema parsed it. */
  input: unknown;
  /** Aborts when the caller goes away or the action's time is up. Pass it to what the handler awaits. */
  signal: AbortSignal;
};

/**
 * An action an extension serves to a UI: the name the manifest declares in `serves.actions`, the
 * zod schemas of what it takes and what it answers, and the handler. The host parses the request
 * with `request` before the handler runs and the answer with `response` after it, so the handler
 * only ever sees a valid input and a UI only ever gets a valid answer. Write one with `defineAction`
 * to get both types from the schemas.
 */
export type ActionContribution = {
  /** Lowercase words joined by hyphens, listed in the manifest's `serves.actions`. */
  name: string;
  /** What the body of a call must parse as. */
  request: z.ZodType;
  /** What the handler's answer must parse as, and be JSON. */
  response: z.ZodType;
  handler: (params: ActionHandlerParams) => unknown;
};

/** An action as the host recorded it when it checked the contribution, with who serves it. */
export type RecordedAction = ActionContribution & { extension: string };

/** What a call to an action says. */
export type ActionCall = {
  extension: string;
  action: string;
  /** The request body as the caller sent it, not yet parsed. */
  body: unknown;
  /** Aborts the call and the handler's signal; the caller's own (a closed connection). */
  signal?: AbortSignal | undefined;
};

/** Why a call to an action failed, as `ExtensionActionError.reason`. */
export type ActionFailure =
  | 'unknown_extension'
  | 'unknown_action'
  | 'invalid_request'
  | 'invalid_response'
  | 'failed'
  | 'timeout'
  | 'aborted';

/** What `defineAction` takes: the schemas decide the types of the handler's input and answer. */
export type ActionDefinition<TRequest extends z.ZodType, TResponse extends z.ZodType> = {
  name: string;
  request: TRequest;
  response: TResponse;
  handler: (params: {
    input: z.output<TRequest>;
    signal: AbortSignal;
  }) => z.input<TResponse> | Promise<z.input<TResponse>>;
};
