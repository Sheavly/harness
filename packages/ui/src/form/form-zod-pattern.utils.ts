/**
 * Whether a regex source has an alternation outside every group and character class, so that
 * `^a|b$` (`^a` or `b$`) is told from `^(?:a|b)$`. Stripping the anchors of the first changes
 * what it matches, because the catalogue anchors the whole pattern.
 */
export function hasTopLevelAlternation(source: string): boolean {
  let depth = 0;
  let inClass = false;

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];

    if (char === '\\') {
      index += 1;
    } else if (inClass) {
      inClass = char !== ']';
    } else if (char === '[') {
      inClass = true;
    } else if (char === '(') {
      depth += 1;
    } else if (char === ')') {
      depth -= 1;
    } else if (char === '|' && depth === 0) {
      return true;
    }
  }

  return false;
}
