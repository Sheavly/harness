/**
 * The code in an exchange body, or undefined for anything else: not JSON, not an object, more or
 * fewer keys than `code`, or a `code` that is not a string. The code's own shape is the store's
 * to judge.
 */
export function parseExchangeBody(params: { text: string }): string | undefined {
  let parsed: unknown;

  try {
    parsed = JSON.parse(params.text);
  } catch (caughtError) {
    // Text that is not JSON is the one expected failure: the caller refuses it like any bad body.
    if (caughtError instanceof SyntaxError) return undefined;

    throw caughtError;
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return undefined;

  const keys = Object.keys(parsed);
  const code: unknown = (parsed as { code?: unknown }).code;

  if (keys.length !== 1 || keys[0] !== 'code' || typeof code !== 'string') return undefined;

  return code;
}
