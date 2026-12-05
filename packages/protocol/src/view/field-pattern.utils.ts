import { PATTERN_FLAGS } from './field.constants.js';
import { isWithinPatternGrammar } from './field-pattern-scan.utils.js';

/**
 * The regular expression of a field's `pattern`: the source compiled with the `v` flag and
 * anchored, so it must match the whole value (as HTML's `pattern` does), never part of it.
 * Undefined when the source is not a valid expression.
 */
export function compilePattern(source: string): RegExp | undefined {
  try {
    // The source must be a whole expression by itself: otherwise `a)|(b` would close the wrapper
    // below early and escape the anchors.
    new RegExp(source, PATTERN_FLAGS);

    return new RegExp(`^(?:${source})$`, PATTERN_FLAGS);
  } catch (caughtError) {
    // An invalid pattern is a SyntaxError; anything else is not ours to hide.
    if (caughtError instanceof SyntaxError) return undefined;

    throw caughtError;
  }
}

/**
 * Whether a field's `pattern` source may be used: it compiles under the `v` flag as written and
 * stays inside the pattern grammar (`isWithinPatternGrammar`), which bounds the work of a match.
 * The length of the source is capped by the schema.
 */
export function isUsablePattern(source: string): boolean {
  return compilePattern(source) !== undefined && isWithinPatternGrammar(source);
}
