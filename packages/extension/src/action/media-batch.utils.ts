import { MEDIA_INPUT_EVENTS } from '@sheavly/protocol/view/media.constants';
import { mediaInputBatchSchema } from '@sheavly/protocol/view/media-input.validator';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { describeRequestIssues } from './action.utils.js';

const MEDIA_KINDS: readonly unknown[] = MEDIA_INPUT_EVENTS;

/**
 * Whether `input` is what the `input` of an invocation holds for a media component: an array with
 * at least one element that is an object whose `t` is one of the media input kinds (`pointer`,
 * `wheel`, `key`, `text`). That is the shape and nothing looser, so an ordinary action whose
 * `input` is a string, a number, an object, an empty array or an array of anything that is not a
 * tagged media event is not touched by the host's media check.
 */
function looksLikeMediaBatch(input: unknown): boolean {
  return (
    Array.isArray(input) &&
    input.some((event: unknown) => isRecord(event) && MEDIA_KINDS.includes(event.t))
  );
}

/** What copying a request body came to: the copy, or the one-line reason it is refused. */
type CopiedBody = { ok: true; body: unknown } | { ok: false; message: string };

/**
 * The request body as a copy the host reads exactly once (`structuredClone`, which calls each
 * getter a single time and keeps the values as plain data). The media check, the action's schema
 * and the handler all use THIS copy, so a getter that answers one thing to a check and another to
 * the handler cannot exist. A body that cannot be cloned (a function, a symbol) is refused, and so
 * is one with an own `__proto__` key, which `Object.assign` in a handler would turn into the
 * prototype of its target. A body that came over HTTP is parsed JSON and never has either.
 */
export function copiedRequestBody(body: unknown): CopiedBody {
  let copy: unknown;

  try {
    copy = structuredClone(body);
  } catch (caughtError) {
    return {
      ok: false,
      message: `body cannot be read as data (${caughtError instanceof Error ? caughtError.name : 'unreadable'})`,
    };
  }

  if (isRecord(copy) && Object.hasOwn(copy, '__proto__')) {
    return { ok: false, message: 'body: __proto__ is not a field' };
  }

  return { ok: true, body: copy };
}

/**
 * What is wrong with the media input of a request body, or `undefined` when there is none or the
 * body carries none. The host runs it before the action's own schema: the Escape rule lives in
 * `mediaInputBatchSchema`, an extension's schema may be lax (or `z.any()`), and a token holder can
 * post any body, so a body whose `input` looks like a media batch must be one the protocol accepts
 * or the handler never runs. The body is read once (`input` is taken a single time) and the answer
 * is a message that holds the schema's own words and none of the values.
 */
export function mediaBatchProblem(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;

  const { input } = body;

  if (!looksLikeMediaBatch(input)) return undefined;

  const parsed = mediaInputBatchSchema.safeParse(input);

  if (parsed.success) return undefined;

  return `input is not a media batch the protocol accepts: ${describeRequestIssues(parsed.error.issues)}`;
}
