import { MAX_LOG_LINE_RUNS, MAX_LOG_LINES } from '@sheavly/protocol/view/component.constants';
import type { SgrMode } from '@sheavly/protocol/view/sgr.types';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import { sgrToRuns } from '@sheavly/protocol/view/sgr.utils';
import type { AuthoredLogLine } from '../authoring/authoring.types.js';
import { authoredLogLineSchema } from '../authoring/authoring.validator.js';
import { LOG_LINES_RULE } from './normalise.constants.js';
import type { NormaliseRule, RuleIssue, RuleNode, RuleResult } from './normalise.types.js';

/** An inline log with raw lines: the only log that has anything to normalise. */
function isRawLog(node: RuleNode): boolean {
  return node.type === 'log' && node.source === undefined && Array.isArray(node.lines);
}

function isWireLine(line: unknown): line is Record<string, unknown> & { text: unknown[] } {
  return isRecord(line) && Array.isArray(line.text);
}

/**
 * A run of a line that is already runs gets the strip rule too: the wire holds no escape or
 * control character whoever wrote the run. Its style (tone, emphasis, link) is kept; a run that
 * is nothing but escapes disappears.
 */
function cleanRun(run: unknown): unknown[] {
  if (!isRecord(run) || typeof run.text !== 'string') return [run];

  return sgrToRuns({ text: run.text, mode: 'strip', maxRuns: MAX_LOG_LINE_RUNS }).map((piece) => ({
    ...run,
    text: piece.text,
  }));
}

/** One line per `\n`; a text that ends in `\n` has no empty line after it. */
function splitLines(text: string): string[] {
  const parts = text.split('\n');

  return parts.length > 1 && parts[parts.length - 1] === '' ? parts.slice(0, -1) : parts;
}

/** The wire lines of one raw line: runs by the SGR rule, with the raw line's tone and time. */
function wireLinesOf(params: { line: AuthoredLogLine; mode: SgrMode }) {
  const { line, mode } = params;

  return splitLines(line.text).map((text) => ({
    text: sgrToRuns({ text, mode, maxRuns: MAX_LOG_LINE_RUNS }),
    ...(line.tone === undefined ? {} : { tone: line.tone }),
    ...(line.at === undefined ? {} : { at: line.at }),
  }));
}

/** Where a raw line is wrong: its index, and the property when the schema names one. */
function lineIssues(params: { index: number; issues: readonly RuleIssueSource[] }): RuleIssue[] {
  const { index, issues } = params;

  return issues.map((issue) => {
    const [property] = issue.path;

    return {
      path: `lines.${String(index)}${typeof property === 'string' ? `.${property}` : ''}`,
      code: issue.code === 'too_big' ? 'too_big' : 'invalid_type',
    };
  });
}

type RuleIssueSource = { path: readonly PropertyKey[]; code: string };

function rewriteLog(node: RuleNode): RuleResult {
  const ansi = node.ansi ?? 'strip';
  const lines: unknown[] = Array.isArray(node.lines) ? node.lines : [];

  if (ansi !== 'strip' && ansi !== 'sgr') {
    return { ok: false, issues: [{ path: 'ansi', code: 'invalid_type' }] };
  }

  const refused: RuleIssue[] = [];
  const wire: unknown[] = [];

  for (const [index, line] of lines.entries()) {
    // Past the cap the wire check refuses the log anyway: stop spending work on it.
    if (wire.length > MAX_LOG_LINES) break;

    // A line whose text is runs is a wire line: cleaned run by run, and judged by the wire check.
    if (isWireLine(line)) {
      wire.push({ ...line, text: line.text.flatMap(cleanRun) });
      continue;
    }

    const parsed = authoredLogLineSchema.safeParse(line);

    if (parsed.success) wire.push(...wireLinesOf({ line: parsed.data, mode: ansi }));
    else refused.push(...lineIssues({ index, issues: parsed.error.issues }));
  }

  if (refused.length > 0) return { ok: false, issues: refused };

  // `ansi` is consumed: on the wire it is for a bound source only.
  const { ansi: _consumed, ...rest } = node;

  return { ok: true, node: { ...rest, lines: wire } };
}

/**
 * The first rule (spec §4.6): every raw inline log line goes through `sgrToRuns` in the log's
 * `ansi` mode (`strip` when absent), so no escape sequence, control or format character reaches
 * the wire, and a line over the run cap folds its tail into the last run instead of failing. A
 * line that is already a wire line (its `text` is runs) has each run stripped the same way and
 * keeps its styles, so a normalised view normalises to itself and no author can put an escape on
 * the wire through runs.
 */
export function logLinesRule(): NormaliseRule {
  return { name: LOG_LINES_RULE, applies: isRawLog, rewrite: rewriteLog };
}
