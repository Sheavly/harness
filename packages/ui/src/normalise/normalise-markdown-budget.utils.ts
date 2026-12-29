import type { ViewIssueCode } from '@sheavly/protocol/view/view.types';
import {
  BLANK_LINE,
  CONTAINER_MARKER,
  DELIMITER,
  MAX_MARKDOWN_DELIMITERS,
  MAX_MARKDOWN_LAZY_LINES,
  MAX_MARKDOWN_LINE_NESTING,
  MAX_MARKDOWN_LINES,
  MAX_MARKDOWN_MARKERS,
  MAX_MARKDOWN_RULE_LINES,
  RULE_LINE,
} from './normalise-markdown.constants.js';

/** The totals of one read of a source: what the parser's superlinear cases are measured in. */
type Totals = { markers: number; lazy: number; ruleLines: number };

/** How many container markers `line` starts with, stopping one past what the parser may nest. */
function leadingMarkers(line: string): number {
  let rest = line;

  for (let count = 0; count <= MAX_MARKDOWN_LINE_NESTING; count += 1) {
    const marker = CONTAINER_MARKER.exec(rest);

    if (marker === null) return count;

    rest = rest.slice(marker[0].length);
  }

  return MAX_MARKDOWN_LINE_NESTING + 1;
}

/** Whether a total is past its cap. */
function pastCaps(totals: Totals): boolean {
  return (
    totals.markers > MAX_MARKDOWN_MARKERS ||
    totals.lazy > MAX_MARKDOWN_LAZY_LINES ||
    totals.ruleLines > MAX_MARKDOWN_RULE_LINES
  );
}

/**
 * What in a source makes the parser slow, found by one linear read before it runs. Every bound
 * is on a count, so the parser's worst case is fixed by the caps and not by the shape of the
 * input: the lines (`MAX_MARKDOWN_LINES`), the container markers in all and on one line, the lines
 * that continue a container without a marker (lazy continuation), the rule lines and the
 * emphasis delimiters. A line nested too deep is `too_deep`; every other cap is `too_big`. The
 * source must be cleaned (`\n` line breaks). Pure text in, a code or nothing out.
 */
export function markdownBudgetIssue(source: string): ViewIssueCode | undefined {
  if ((source.match(DELIMITER)?.length ?? 0) > MAX_MARKDOWN_DELIMITERS) return 'too_big';

  const lines = source.split('\n');

  if (lines.length > MAX_MARKDOWN_LINES) return 'too_big';

  const totals: Totals = { markers: 0, lazy: 0, ruleLines: 0 };
  // A blank line ends what a container line opened: only lines after one and before the next
  // blank line can be lazy.
  let continuing = false;

  for (const line of lines) {
    // Blank as CommonMark has it: `trim` would also drop a no-break space, which is text.
    if (BLANK_LINE.test(line)) {
      continuing = false;
      continue;
    }

    const markers = leadingMarkers(line);

    if (markers > MAX_MARKDOWN_LINE_NESTING) return 'too_deep';

    totals.markers += markers;
    totals.lazy += markers === 0 && continuing ? 1 : 0;
    totals.ruleLines += RULE_LINE.test(line) ? 1 : 0;
    continuing = continuing || markers > 0;

    if (pastCaps(totals)) return 'too_big';
  }

  return undefined;
}
