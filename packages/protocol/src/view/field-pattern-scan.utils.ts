import {
  BACKREFERENCE_DIGIT_PATTERN,
  BRACE_QUANTIFIER_MAX_CHARS,
  BRACE_QUANTIFIER_PATTERN,
  MAX_PATTERN_ALTERNATIVES,
  MAX_PATTERN_CHOICES,
  MAX_PATTERN_QUANTIFIERS,
  MAX_PATTERN_REPEAT,
  MAX_PATTERN_UNBOUNDED,
  STRING_PROPERTY_PATTERN,
} from './field.constants.js';

/** A group still open: whether it holds a quantifier or a branch (itself or nested), and its alternatives. */
type Frame = { quantified: boolean; branched: boolean; alternatives: number };

/** What the last thing read was, which decides what a quantifier after it may apply to. */
type Last = 'none' | 'single' | 'plainGroup' | 'busyGroup' | 'quantifier';

/** `root` is the top level; `open` are the groups opened and not yet closed, innermost last. */
type Scan = {
  root: Frame;
  open: Frame[];
  index: number;
  last: Last;
  quantifiers: number;
  unbounded: number;
  choices: number;
};

type Quantifier = { min: number; max: number | undefined; length: number };

/** The innermost open group, or the top level. */
function current(scan: Scan): Frame {
  return scan.open.at(-1) ?? scan.root;
}

/**
 * The index after the escape that starts at `index` (a backslash), or undefined when the escape is
 * refused: a backreference (`\1`, `\k<n>`), a class string literal (`\q{..}`) or a property of
 * strings (`\p{RGI_Emoji}`), all of which can match one text in several ways.
 */
function afterEscape(params: { source: string; index: number }): number | undefined {
  const { source, index } = params;
  const next = source[index + 1];

  if (next === undefined || next === 'k' || next === 'q') return undefined;

  if (BACKREFERENCE_DIGIT_PATTERN.test(next)) return undefined;

  if (next !== 'p' && next !== 'P' && next !== 'u') return index + 2;

  if (source[index + 2] !== '{') return index + 2;

  const end = source.indexOf('}', index + 2);

  if (end < 0) return undefined;

  if (next !== 'u' && STRING_PROPERTY_PATTERN.test(source.slice(index + 3, end))) return undefined;

  return end + 1;
}

/** The index after the class that starts at `index`, nested classes included; undefined if refused. */
function afterClass(params: { source: string; index: number }): number | undefined {
  const { source } = params;
  let { index } = params;
  let depth = 0;

  while (index < source.length) {
    const character = source[index];

    if (character === '\\') {
      const next = afterEscape({ source, index });

      if (next === undefined) return undefined;

      index = next;
    } else {
      if (character === '[') depth += 1;
      else if (character === ']') depth -= 1;

      index += 1;

      if (depth === 0) return index;
    }
  }

  return undefined;
}

/** The quantifier that starts at `index`, or undefined when it is not a valid, allowed one. */
function readQuantifier(params: { source: string; index: number }): Quantifier | undefined {
  const { source, index } = params;
  const character = source[index];

  if (character === '*') return { min: 0, max: undefined, length: 1 };

  if (character === '+') return { min: 1, max: undefined, length: 1 };

  if (character === '?') return { min: 0, max: 1, length: 1 };

  const brace = BRACE_QUANTIFIER_PATTERN.exec(
    source.slice(index, index + BRACE_QUANTIFIER_MAX_CHARS),
  );

  if (!brace) return undefined;

  const min = Number(brace[1]);
  const upper = brace[3];

  if (brace[2] === undefined) return { min, max: min, length: brace[0].length };

  return { min, max: upper === '' ? undefined : Number(upper), length: brace[0].length };
}

/** Applies a quantifier to what came before it; false when the grammar refuses it. */
function applyQuantifier(params: { scan: Scan; quantifier: Quantifier }): boolean {
  const { scan, quantifier } = params;
  const { min, max } = quantifier;

  scan.quantifiers += 1;

  if (scan.quantifiers > MAX_PATTERN_QUANTIFIERS || scan.last === 'busyGroup') return false;

  current(scan).quantified = true;

  if (max === undefined) {
    scan.unbounded += 1;

    return scan.unbounded <= MAX_PATTERN_UNBOUNDED && scan.last !== 'plainGroup';
  }

  scan.choices *= max - min + 1;

  return max <= MAX_PATTERN_REPEAT && scan.choices <= MAX_PATTERN_CHOICES;
}

/** Reads a quantifier at the scan; a `?` right after one is the lazy marker, not another. */
function stepQuantifier(params: { scan: Scan; source: string }): boolean {
  const { scan, source } = params;

  if (scan.last === 'quantifier' && source[scan.index] === '?') {
    scan.index += 1;
    scan.last = 'single';

    return true;
  }

  const quantifier = readQuantifier({ source, index: scan.index });

  if (!quantifier || !applyQuantifier({ scan, quantifier })) return false;

  scan.index += quantifier.length;
  scan.last = 'quantifier';

  return true;
}

/** Opens a group; only the plain `(` and `(?:` forms are allowed (no look-around, no names). */
function stepOpenGroup(params: { scan: Scan; source: string }): boolean {
  const { scan, source } = params;

  if (source[scan.index + 1] === '?' && source[scan.index + 2] !== ':') return false;

  scan.index += source[scan.index + 1] === '?' ? 3 : 1;
  scan.open.push({ quantified: false, branched: false, alternatives: 1 });
  scan.last = 'none';

  return true;
}

/** Closes a group, folding what it holds into its parent. */
function stepCloseGroup(scan: Scan): boolean {
  const frame = scan.open.pop();

  // A source that compiles never closes a group it did not open.
  if (!frame) return false;

  const branched = frame.branched || frame.alternatives > 1;

  scan.choices *= frame.alternatives;
  current(scan).quantified ||= frame.quantified;
  current(scan).branched ||= branched;
  scan.index += 1;
  scan.last = frame.quantified || branched ? 'busyGroup' : 'plainGroup';

  return scan.choices <= MAX_PATTERN_CHOICES;
}

function stepAlternative(scan: Scan): boolean {
  const frame = current(scan);

  frame.alternatives += 1;
  scan.index += 1;
  scan.last = 'none';

  return frame.alternatives <= MAX_PATTERN_ALTERNATIVES;
}

/** Where the atom at the scan ends: an escape, a class, or any other single character. */
function afterAtom(params: { scan: Scan; source: string }): number | undefined {
  const { scan, source } = params;
  const character = source[scan.index];

  if (character === '\\') return afterEscape({ source, index: scan.index });

  if (character === '[') return afterClass({ source, index: scan.index });

  return scan.index + 1;
}

function stepAtom(params: { scan: Scan; source: string }): boolean {
  const { scan } = params;
  const next = afterAtom(params);

  if (next === undefined) return false;

  scan.index = next;
  scan.last = 'single';

  return true;
}

/** One step of the scan; false when the grammar refuses the pattern. */
function step(params: { scan: Scan; source: string }): boolean {
  const { scan, source } = params;
  const character = source[scan.index];

  if (character === '(') return stepOpenGroup(params);

  if (character === ')') return stepCloseGroup(scan);

  if (character === '|') return stepAlternative(scan);

  if (character === '*' || character === '+' || character === '?' || character === '{') {
    return stepQuantifier(params);
  }

  return stepAtom(params);
}

/**
 * Whether a source that already compiles stays inside the pattern grammar: no look-around,
 * backreference, named group, class string or property of strings; at most one unbounded
 * quantifier and it on a single atom; no quantifier on a group holding a quantifier or an
 * alternation; bounded repeats of at most `MAX_PATTERN_REPEAT`; at most `MAX_PATTERN_QUANTIFIERS`
 * quantifiers; at most `MAX_PATTERN_ALTERNATIVES` alternatives per group; and the product of the
 * choices at most `MAX_PATTERN_CHOICES`. One left-to-right scan, linear in the source, no regex
 * run on the source. The grammar bounds the work of matching, see docs/view.md.
 */
export function isWithinPatternGrammar(source: string): boolean {
  const scan: Scan = {
    root: { quantified: false, branched: false, alternatives: 1 },
    open: [],
    index: 0,
    last: 'none',
    quantifiers: 0,
    unbounded: 0,
    choices: 1,
  };

  while (scan.index < source.length) {
    if (!step({ scan, source })) return false;
  }

  const { alternatives } = scan.root;

  return (
    alternatives <= MAX_PATTERN_ALTERNATIVES && scan.choices * alternatives <= MAX_PATTERN_CHOICES
  );
}
