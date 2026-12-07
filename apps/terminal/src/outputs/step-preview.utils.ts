import { isGrepResult } from '@sheavly/coding/grep/grep-format.utils';
import type { GrepResult } from '@sheavly/coding/grep/grep.types';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { modelLine } from '../render/render.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { PREVIEW_MATCHES, PREVIEW_TAIL_LINES, SEARCH_ROW_MAX } from './outputs.constants.js';
import type { StepPreview } from './outputs.types.js';

/**
 * The lines of a tool's output as a person reads them: escape codes dropped, a progress bar that
 * redraws itself with `\r` reduced to its last state, tabs widened, every other control character
 * shown as its visible code, trailing blanks cut, and runs of blank lines (and any at either end)
 * collapsed away. Never throws, whatever the bytes.
 */
export function outputLines(content: string): string[] {
  const lines: string[] = [];

  for (const raw of stripVTControlCharacters(content).split('\n')) {
    const redrawn = raw.replace(/\r+$/, '').split('\r').at(-1) ?? '';
    const line = plainTerminalText(redrawn).replaceAll('\t', '  ').trimEnd();
    const repeatsBlank = line === '' && (lines.length === 0 || lines.at(-1) === '');

    if (!repeatsBlank) lines.push(line);
  }

  while (lines.at(-1) === '') lines.pop();

  return lines;
}

/**
 * What a preview reads of a search, for the three modes; the artifact's own type is not trusted at
 * runtime. A number is finite (zod's `number` refuses `Infinity` and `NaN`).
 */
const searchShape = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('content'),
    truncated: z.boolean(),
    matches: z.array(z.object({ path: z.string(), line: z.number() })),
  }),
  z.object({ mode: z.literal('files'), truncated: z.boolean(), files: z.array(z.string()) }),
  z.object({
    mode: z.literal('count'),
    truncated: z.boolean(),
    counts: z.array(z.object({ path: z.string(), count: z.number() })),
  }),
]);

function hasSearchShape(result: GrepResult): boolean {
  return searchShape.safeParse(result).success;
}

function countOf(params: { count: number; one: string; many: string; more: boolean }): string {
  const { count, one, many, more } = params;

  return `${count}${more ? '+' : ''} ${count === 1 && !more ? one : many}`;
}

/** A search's count and first matches: `path:line` for a match, a path for a file, a path and its count. */
function searchPreview(result: GrepResult): StepPreview {
  const more = result.truncated;
  let items: string[];
  let found: string;

  if (result.mode === 'files') {
    items = result.files;
    found = countOf({ count: items.length, one: 'file', many: 'files', more });
  } else if (result.mode === 'count') {
    items = result.counts.map(({ path, count }) => `${path} (${count})`);

    const total = result.counts.reduce((sum, { count }) => sum + count, 0);

    found = `${countOf({ count: total, one: 'match', many: 'matches', more })} in ${countOf({ count: items.length, one: 'file', many: 'files', more: false })}`;
  } else {
    items = result.matches.map(({ path, line }) => `${path}:${line}`);

    const files = new Set(result.matches.map(({ path }) => path)).size;

    found = `${countOf({ count: items.length, one: 'match', many: 'matches', more })} in ${countOf({ count: files, one: 'file', many: 'files', more: false })}`;
  }

  // A path is tool data, and a file name may hold a line break: one row is one line, whatever it holds.
  const rows = items
    .slice(0, PREVIEW_MATCHES)
    .map((item) => modelLine({ text: item, max: SEARCH_ROW_MAX }));

  return {
    kind: 'matches',
    heading: items.length === 0 ? 'no matches' : found,
    rows,
    hidden: items.length - rows.length,
  };
}

/**
 * What to show of a finished step's output, bounded: the last `PREVIEW_TAIL_LINES` lines of a
 * command's output, or a search's count and its first `PREVIEW_MATCHES` results. `undefined` for a
 * tool with nothing of the kind to show, or a command that printed nothing.
 */
export function stepPreview(params: {
  content: string;
  artifacts: readonly ToolArtifact[];
  runsCommand: boolean;
}): StepPreview | undefined {
  const search = params.artifacts.find(isGrepResult);

  // A search whose data is not the shape the tool declares (a stored run, a changed tool) gets no
  // preview, only its summary line: drawing must not throw.
  if (search) return hasSearchShape(search) ? searchPreview(search) : undefined;
  if (!params.runsCommand) return undefined;

  const lines = outputLines(params.content);

  if (lines.length === 0) return undefined;

  const rows = lines.slice(-PREVIEW_TAIL_LINES);

  return { kind: 'tail', heading: undefined, rows, hidden: lines.length - rows.length };
}
