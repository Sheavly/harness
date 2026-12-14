import { LAUNCH_CODE_PATTERN, LAUNCH_FRAGMENT_KEY } from './shell.constants.js';

/**
 * The launch code in an address fragment (`#code=<code>`), or undefined for any other fragment:
 * none, another key, more than one pair, or a value that is not the shape of a code. Only the
 * shape is judged here; whether the code works is the gateway's to say.
 */
export function readLaunchCode(params: { hash: string }): string | undefined {
  const pairs = [...new URLSearchParams(params.hash.replace(/^#/, ''))];
  const [pair] = pairs;

  if (pairs.length !== 1 || pair === undefined) return undefined;

  const [key, value] = pair;

  if (key !== LAUNCH_FRAGMENT_KEY || !LAUNCH_CODE_PATTERN.test(value)) return undefined;

  return value;
}
