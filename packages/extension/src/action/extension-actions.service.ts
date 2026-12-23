import {
  EXTENSION_NAME_PATTERN,
  MAX_EXTENSION_NAME_CHARS,
} from '@sheavly/protocol/extension/extension.constants';
import type { JsonValue } from '@sheavly/protocol/extension/extension.types';
import { jsonValueSchema } from '@sheavly/protocol/extension/extension.validator';
import { jsonBytes } from '@sheavly/protocol/extension/extension.utils';
import { ExtensionActionError } from '../errors/action.errors.js';
import { ACTION_TIMEOUT_MS, MAX_ACTION_RESPONSE_BYTES, REASON_TEXT } from './action.constants.js';
import type { ActionCall, RecordedAction } from './action.types.js';
import { describeAnswerIssues, describeRequestIssues } from './action.utils.js';
import { copiedRequestBody, mediaBatchProblem } from './media-batch.utils.js';

/** The fixed failures `#run` built for a handler's failure, to tell them from an error a handler threw. */
const fixedFailures = new WeakSet<object>();

/** Whether `name` can be an extension's or an action's: the manifest's rule, checked and never normalised. */
function isName(name: string): boolean {
  return name.length <= MAX_EXTENSION_NAME_CHARS && EXTENSION_NAME_PATTERN.test(name);
}

/**
 * Calls the actions the extensions of one run serve, for a UI. It is the one place that holds an
 * action to its schemas: the body is parsed with the action's `request` before the handler runs,
 * the answer with its `response` after, and the answer must be JSON of a bounded size. A handler
 * that throws, answers off its schema or runs past its time fails with an `ExtensionActionError`
 * whose `message` says nothing of the cause (it is in `cause`, for a log). Built once per run from
 * what the extension host merged, so it can call only what the extensions declared and contributed.
 */
export class ExtensionActions {
  readonly #actions: ReadonlyMap<string, RecordedAction>;
  readonly #active: ReadonlySet<string>;
  readonly #timeoutMs: number;

  constructor(params: {
    /** `MergedContributions.actions`. */
    actions: readonly RecordedAction[];
    /** The extensions that activated (`ActivationResult.active`): an action of one that is not is not served. */
    active: readonly string[];
    /** How long one call may run; default `ACTION_TIMEOUT_MS`. */
    timeoutMs?: number;
  }) {
    this.#actions = new Map(
      params.actions.map((action) => [`${action.extension}/${action.name}`, action]),
    );
    this.#active = new Set(params.active);
    this.#timeoutMs = params.timeoutMs ?? ACTION_TIMEOUT_MS;
  }

  /**
   * Calls `action` of `extension` with `body`, and answers what the handler answered, as JSON the
   * action's response schema accepted. Both names must be a kebab name (`isName`): anything else,
   * `..`, a slash, a dot, upper case, is not looked up at all. Throws an `ExtensionActionError`:
   * `unknown_extension` or `unknown_action` for a name nothing is served under (a message that
   * names a name only when it is a valid one), `invalid_request` for a body its schema refuses,
   * `timeout` after `timeoutMs`, `aborted` when `signal` aborts, and `failed` or `invalid_response`
   * for what the action did.
   */
  async call(call: ActionCall): Promise<JsonValue> {
    const found = this.#find(call);
    const input = parsedInput({ found, call });
    const answer = await this.#run({ found, call, input });

    return checkedAnswer({ found, answer });
  }

  /** The action `call` names, or the `ExtensionActionError` that says which of its names is unknown. */
  #find(call: ActionCall): RecordedAction {
    const { extension, action } = call;
    const unknown = (reason: 'unknown_extension' | 'unknown_action', message: string) =>
      new ExtensionActionError({ reason, extension, action, message });

    if (!isName(extension) || !this.#active.has(extension)) {
      throw unknown(
        'unknown_extension',
        isName(extension)
          ? `No extension ${extension} is active in this conversation`
          : 'No extension has that name',
      );
    }

    const found = isName(action) ? this.#actions.get(`${extension}/${action}`) : undefined;

    if (found) return found;

    throw unknown(
      'unknown_action',
      isName(action)
        ? `Extension ${extension} serves no action ${action}`
        : `Extension ${extension} serves no action by that name`,
    );
  }

  /**
   * Runs the handler under the caller's signal and the call's own deadline. The call stops waiting
   * when either aborts, even if the handler ignores its signal.
   */
  async #run(params: {
    found: RecordedAction;
    call: ActionCall;
    input: unknown;
  }): Promise<unknown> {
    const { found, call, input } = params;
    // A timer of our own, not `AbortSignal.timeout`, so it is cleared when the call ends.
    const deadline = new AbortController();
    const timer = setTimeout(
      () => deadline.abort(new DOMException('The action ran past its time', 'TimeoutError')),
      this.#timeoutMs,
    );
    const signal = AbortSignal.any(
      call.signal === undefined ? [deadline.signal] : [call.signal, deadline.signal],
    );
    // The caller's own abort wins over the deadline when both hold; anything else is the handler's.
    const failure = (cause: unknown) => {
      const reason = reasonOf({ caller: call.signal, deadline: deadline.signal });
      const error = new ExtensionActionError({
        reason,
        extension: found.extension,
        action: found.name,
        message: `Action ${found.name} of extension ${found.extension} ${REASON_TEXT[reason]}`,
        cause,
      });

      fixedFailures.add(error);

      return error;
    };
    // Rejects when the call is stopped, so a handler that ignores its signal is not waited for.
    const stopped = new Promise<never>((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(failure(signal.reason)), { once: true });
    });

    try {
      signal.throwIfAborted();

      return await Promise.race([
        // An async arrow so a handler that throws before it returns a promise is caught here too.
        (async () => found.handler({ input, signal }))(),
        stopped,
      ]);
    } catch (caughtError) {
      // Only the failure built above passes: an `ExtensionActionError` a handler throws is its own
      // and could carry any reason or message, so it is a cause like any other throw.
      throw caughtError instanceof ExtensionActionError && fixedFailures.has(caughtError)
        ? caughtError
        : failure(caughtError);
    } finally {
      clearTimeout(timer);
    }
  }
}

/** Why a stopped call stopped: the caller left, the deadline passed, or neither (the handler failed). */
function reasonOf(params: {
  caller: AbortSignal | undefined;
  deadline: AbortSignal;
}): 'aborted' | 'timeout' | 'failed' {
  if (params.caller?.aborted) return 'aborted';

  return params.deadline.aborted ? 'timeout' : 'failed';
}

/**
 * `call.body` as the action's request schema parses it, after the host's own media check (a body
 * whose `input` looks like a media batch must be a valid one). A body either refuses is
 * `invalid_request`, the only failure whose message is for the caller; a schema that throws is the extension's own
 * failure.
 */
function parsedInput(params: { found: RecordedAction; call: ActionCall }): unknown {
  const { found, call } = params;
  const identity = { extension: found.extension, action: found.name };
  const copy = copiedRequestBody(call.body);
  let parsed: ReturnType<typeof found.request.safeParse>;

  if (!copy.ok) {
    throw new ExtensionActionError({
      ...identity,
      reason: 'invalid_request',
      message: copy.message,
    });
  }

  const mediaProblem = mediaBatchProblem(copy.body);

  // Before the action's own schema, which may be lax: the Escape rule is the host's to hold. The
  // check, the schema and (through the parse) the handler all use the one copy read above.
  if (mediaProblem !== undefined) {
    throw new ExtensionActionError({
      ...identity,
      reason: 'invalid_request',
      message: mediaProblem,
    });
  }

  try {
    parsed = found.request.safeParse(copy.body);
  } catch (caughtError) {
    throw new ExtensionActionError({
      ...identity,
      reason: 'failed',
      message: `Action ${found.name} of extension ${found.extension} failed`,
      cause: caughtError,
    });
  }

  if (parsed.success) return parsed.data;

  throw new ExtensionActionError({
    ...identity,
    reason: 'invalid_request',
    message: describeRequestIssues(parsed.error.issues),
  });
}

/**
 * What the handler answered, as the action's response schema parsed it and as JSON (a value JSON
 * cannot hold, `undefined` or a `Date` among them, fails), within `MAX_ACTION_RESPONSE_BYTES`.
 * Anything else is `invalid_response`, with the schema's issue paths and codes in `cause` and no
 * value in the message.
 */
function checkedAnswer(params: { found: RecordedAction; answer: unknown }): JsonValue {
  const { found, answer } = params;
  const refuse = (problem: string, cause?: unknown) =>
    new ExtensionActionError({
      reason: 'invalid_response',
      extension: found.extension,
      action: found.name,
      message: `Action ${found.name} of extension ${found.extension} answered ${problem}`,
      cause,
    });
  let parsed: ReturnType<typeof found.response.safeParse>;

  try {
    parsed = found.response.safeParse(answer);
  } catch (caughtError) {
    throw refuse('with a value its response schema could not check', caughtError);
  }

  if (!parsed.success) {
    throw refuse('off its response schema', describeAnswerIssues(parsed.error.issues));
  }

  let json: ReturnType<typeof jsonValueSchema.safeParse>;
  let bytes = 0;

  // A cyclic or very deep value overflows the stack in either walk: it is not JSON we can serve.
  // The size is a second walk the HTTP handler repeats; left as is, to keep one place for the cap.
  try {
    json = jsonValueSchema.safeParse(parsed.data);
    if (json.success) bytes = jsonBytes(json.data);
  } catch (caughtError) {
    throw refuse('with a value that could not be read as JSON', caughtError);
  }

  if (!json.success) throw refuse('with a value that is not JSON');

  if (bytes > MAX_ACTION_RESPONSE_BYTES) throw refuse('with too much data');

  return json.data;
}
