import type {
  CheckOutcome,
  Observed,
  RunExpectation,
  RunSources,
  TextCheck,
} from './check.types.js';
import type { EntryEvent } from '@sheavly/protocol/event/event.types';
import { CANNOT_JUDGE_OMITTED } from './workbook.constants.js';
import type { CaptureReport, RunEvent } from './workbook.types.js';
import { toolsUsed } from './workbook.utils.js';

// --- Judging a run ---

/** Keeps successful and failed foreground output separate, grouped by tool, never model claims. */
export function toolResultOutputs(
  events: readonly EntryEvent[],
): Pick<Observed, 'toolResults' | 'toolErrors'> {
  const results = new Map<string, string>();
  const errors = new Map<string, string>();

  for (const event of events) {
    if (event.type !== 'tool_result' || event.message.role !== 'tool') {
      continue;
    }

    const name = event.call.name;
    const output = event.message.isError ? errors : results;

    output.set(name, [output.get(name), event.message.content].filter(Boolean).join('\n'));
  }

  return { toolResults: Object.fromEntries(results), toolErrors: Object.fromEntries(errors) };
}

/**
 * What a check reads of a run's events: their types, the hooks that added context, the tools
 * called and the foreground tool output. The one place `events.jsonl` is turned into evidence, so
 * a run's events, however they were made, are judged the same way.
 */
export function eventObservations(
  events: readonly RunEvent[],
): Pick<
  Observed,
  'toolResults' | 'toolErrors' | 'omittedResults' | 'events' | 'contextHooks' | 'tools'
> {
  return {
    ...toolResultOutputs(events),
    omittedResults: events.flatMap((event) =>
      event.type === 'tool_result' && event.omitted ? [event.call.name] : [],
    ),
    events: events.map((event) => event.type),
    contextHooks: events
      .filter((event) => event.type === 'context_added')
      .map((event) => event.hook),
    tools: toolsUsed(events),
  };
}

/** `/…/flags` is a regex; anything else is a plain substring. */
function matches(params: { pattern: string; text: string }): boolean {
  const { pattern, text } = params;
  const regex = /^\/(.+)\/([a-z]*)$/s.exec(pattern);

  if (!regex?.[1]) return text.includes(pattern);

  return new RegExp(regex[1], regex[2]).test(text);
}

/** Problems with the text targets: an expected pattern missing, or a forbidden one present. */
function textProblems(params: TextCheck): string[] {
  const { wanted = [], forbidden = [], target, text } = params;

  return [
    ...wanted.filter((pattern) => !matches({ pattern, text })).map((p) => `${target} lacks ${p}`),
    ...forbidden.filter((pattern) => matches({ pattern, text })).map((p) => `${target} has ${p}`),
  ];
}

/** Problems with the named targets (events, tools): one expected and missing, or forbidden. */
function nameProblems(params: {
  wanted: string[] | undefined;
  forbidden: string[] | undefined;
  target: string;
  seen: readonly string[];
}): string[] {
  const { wanted = [], forbidden = [], target, seen } = params;

  return [
    ...wanted.filter((name) => !seen.includes(name)).map((name) => `no ${name} in ${target}`),
    ...forbidden.filter((name) => seen.includes(name)).map((name) => `${name} in ${target}`),
  ];
}

/**
 * The problems with a tool's output when one of its results was left out: a forbidden pattern that
 * is there is still a finding, but what was expected and is not there, or forbidden and not seen,
 * cannot be told from what the lost result held, so that is `CANNOT_JUDGE_OMITTED` and a failure.
 */
function omittedProblems(params: TextCheck): string[] {
  const { wanted = [], forbidden = [], target, text } = params;
  const found = textProblems({ wanted: undefined, forbidden, target, text });
  const unknown = [...wanted, ...forbidden].some((pattern) => !matches({ pattern, text }));

  return unknown ? [...found, `${target}: ${CANNOT_JUDGE_OMITTED}`] : found;
}

/** Matches recorded tool output without allowing inherited keys or another tool's output. */
function toolOutputProblems(params: {
  wanted: Record<string, string[]> | undefined;
  forbidden: Record<string, string[]> | undefined;
  target: string;
  output: Readonly<Record<string, string>>;
  omitted: readonly string[];
}): string[] {
  const { wanted = {}, forbidden = {}, target, output, omitted } = params;

  return [...new Set([...Object.keys(wanted), ...Object.keys(forbidden)])].flatMap((tool) => {
    const problems = omitted.includes(tool) ? omittedProblems : textProblems;

    return problems({
      wanted: Object.hasOwn(wanted, tool) ? wanted[tool] : undefined,
      forbidden: Object.hasOwn(forbidden, tool) ? forbidden[tool] : undefined,
      target: `${target}.${tool}`,
      text: Object.hasOwn(output, tool) ? (output[tool] ?? '') : '',
    });
  });
}

/**
 * Why a run's recording cannot be trusted to judge it, empty when it can: the channels had not
 * delivered their last entries when the wait ended, or a channel was read from its tail and so
 * lacks what came before. A run with no report (saved before it, or one that failed) has none.
 */
export function incompleteRecording(capture: CaptureReport | undefined): string[] {
  if (capture === undefined) return [];

  return [
    ...(capture.settled
      ? []
      : ['recording incomplete: the channels had not delivered their last entries']),
    ...(capture.tailedChannels.length > 0
      ? [
          `recording incomplete: ${capture.tailedChannels.join(', ')} read from its tail, not its start`,
        ]
      : []),
  ];
}

/** Every expectation `observed` breaks, as readable lines; empty when the run passed. */
export function judgeRun(params: { expectation: RunExpectation; observed: Observed }): string[] {
  const { expectation, observed } = params;
  const { expect: wanted = {}, forbid = {} } = expectation;
  const attributes = (['outcome', 'adapter'] as const).flatMap((target) =>
    wanted[target] && wanted[target] !== observed[target]
      ? [`${target} ${observed[target]}, expected ${wanted[target]}`]
      : [],
  );

  return [
    ...(['transcript', 'reply'] as const).flatMap((target) =>
      textProblems({
        wanted: wanted[target],
        forbidden: forbid[target],
        target,
        text: observed[target],
      }),
    ),
    ...(['toolResults', 'toolErrors'] as const).flatMap((target) =>
      toolOutputProblems({
        wanted: wanted[target],
        forbidden: forbid[target],
        target,
        output: observed[target],
        omitted: observed.omittedResults,
      }),
    ),
    ...(['events', 'tools', 'contextHooks'] as const).flatMap((target) =>
      nameProblems({
        wanted: wanted[target],
        forbidden: forbid[target],
        target,
        seen: observed[target],
      }),
    ),
    ...attributes,
  ];
}

/** True if a change to `file` (repo-relative, `/`-separated) makes a check with `areas` relevant. */
export function touchesAreas(params: {
  areas: readonly string[];
  files: readonly string[];
}): boolean {
  const { areas, files } = params;

  return files.some((file) =>
    areas.some((area) => file === area || file.startsWith(`${area.replace(/\/$/, '')}/`)),
  );
}

/**
 * True if `file` (repo-relative, `/`-separated) is source a run executes. One list, read by
 * both `workbook check` and the stop hook's nudge, so they agree on what needs a check.
 */
export function isRunSource(params: { sources: RunSources; file: string }): boolean {
  const { sources, file } = params;

  return (
    sources.include.some((prefix) => file.startsWith(prefix)) &&
    !sources.exclude.some((marker) => file.includes(marker))
  );
}

// --- Reporting ---

/** One line per check, with each failed attempt's problems under it. */
export function formatReport(outcomes: CheckOutcome[]): string {
  const marks = { passed: '✓', passed_on_retry: '~', failed: '✗', interrupted: '⏹' } as const;
  const lines = outcomes.flatMap((outcome) => [
    `${marks[outcome.status]} ${outcome.prompt}  ${outcome.status.replaceAll('_', ' ')}  (runs ${outcome.runs.join(', ')})`,
    ...outcome.attempts.flatMap((problems, index) =>
      problems.map((problem) => `    try ${index + 1}: ${problem}`),
    ),
  ]);

  return [...lines, '', summaryLine(outcomes)].join('\n');
}

/** The last line: stopped, failed, or all passed; only a run of nothing but passes says "passed". */
function summaryLine(outcomes: CheckOutcome[]): string {
  const count = (status: CheckOutcome['status']) =>
    outcomes.filter((outcome) => outcome.status === status).length;

  if (count('interrupted') > 0) {
    return `stopped (Ctrl+C) after ${outcomes.length} check(s): not a pass`;
  }

  const failed = count('failed');

  return failed ? `${failed} of ${outcomes.length} failed` : `all ${outcomes.length} passed`;
}
