import { isGrepResult } from '@sheavly/coding/grep/grep-format.utils';
import { isFileRead } from '@sheavly/coding/read-file/read-file.utils';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import { stripVTControlCharacters } from 'node:util';
import { z } from 'zod';
import { languageOfPath } from '../markdown/code-languages.utils.js';
import { escapeCodeLine } from '../markdown/highlight-code.utils.js';
import { modelLine } from '../render/render.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import {
  PREVIEW_MATCHES,
  PREVIEW_READ_LINES,
  PREVIEW_TAIL_LINES,
  SEARCH_ROW_MAX,
  SOURCE_LINE_MAX,
} from './outputs.constants.js';
import type { PreviewCode, StepPreview } from './outputs.types.js';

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
    matches: z.array(z.object({ path: z.string(), line: z.number(), text: z.string().optional() })),
  }),
  z.object({ mode: z.literal('files'), truncated: z.boolean(), files: z.array(z.string()) }),
  z.object({
    mode: z.literal('count'),
    truncated: z.boolean(),
    counts: z.array(z.object({ path: z.string(), count: z.number() })),
  }),
]);

type SearchArtifact = z.infer<typeof searchShape>;

/** What a file read says about itself, as far as showing its first lines needs. */
const readShape = z.object({
  path: z.string(),
  startLine: z.number().int(),
  endLine: z.number().int(),
});

/**
 * One line of a file or a match as the preview holds it: bounded, one line (a tab is two spaces),
 * escaped. The model's and the file's text is data: it only ever reaches the screen through this.
 */
function sourceLine(text: string): string {
  return escapeCodeLine(text.slice(0, SOURCE_LINE_MAX).replace(/[\r\n]+/g, ' ')).trimEnd();
}

/** The text a match row shows after its `path:line`: the matched line, trimmed, with its path's language. */
function matchCode(params: { path: string; text?: string | undefined }): PreviewCode | undefined {
  const text = sourceLine((params.text ?? '').trim());

  return text === '' ? undefined : { text, lang: languageOfPath(params.path) };
}

function countOf(params: { count: number; one: string; many: string; more: boolean }): string {
  const { count, one, many, more } = params;

  return `${count}${more ? '+' : ''} ${count === 1 && !more ? one : many}`;
}

/** A search's count and first matches: `path:line` for a match, a path for a file, a path and its count. */
function searchPreview(result: SearchArtifact): StepPreview {
  const more = result.truncated;
  let items: string[];
  let found: string;
  let code: (PreviewCode | undefined)[] | undefined;

  if (result.mode === 'files') {
    items = result.files;
    found = countOf({ count: items.length, one: 'file', many: 'files', more });
  } else if (result.mode === 'count') {
    items = result.counts.map(({ path, count }) => `${path} (${count})`);

    const total = result.counts.reduce((sum, { count }) => sum + count, 0);

    found = `${countOf({ count: total, one: 'match', many: 'matches', more })} in ${countOf({ count: items.length, one: 'file', many: 'files', more: false })}`;
  } else {
    items = result.matches.map(({ path, line }) => `${path}:${line}`);
    code = result.matches.slice(0, PREVIEW_MATCHES).map(matchCode);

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
    ...(code !== undefined && { matchCode: code }),
  };
}

/**
 * The first `PREVIEW_READ_LINES` lines of a file `read_file` read, with the real number of the
 * first one and the language its path names. The result's text is the lines it read, then a note
 * when it left some out, so only the first `endLine - startLine + 1` lines are the file's.
 */
function readPreview(params: {
  content: string;
  read: z.infer<typeof readShape>;
}): StepPreview | undefined {
  const { content, read } = params;
  const shown = read.endLine - read.startLine + 1;

  if (PREVIEW_READ_LINES < 1 || shown < 1) return undefined;

  const rows = content
    .split('\n', Math.min(shown, PREVIEW_READ_LINES))
    .map((line) => sourceLine(line));

  return {
    kind: 'read',
    heading: undefined,
    rows,
    hidden: Math.max(shown - rows.length, 0),
    source: { lang: languageOfPath(read.path), firstLine: read.startLine },
  };
}

/**
 * What to show of a finished step's output, bounded: the last `PREVIEW_TAIL_LINES` lines of a
 * command's output, a search's count and its first `PREVIEW_MATCHES` results (with the matched
 * text when the search carries it), or the first `PREVIEW_READ_LINES` lines of a file read.
 * `undefined` for a tool with nothing of the kind to show, or a command that printed nothing.
 * The one place that decides what is previewed: a command's output is never read as code.
 */
export function stepPreview(params: {
  content: string;
  artifacts: readonly ToolArtifact[];
  runsCommand: boolean;
}): StepPreview | undefined {
  const search = params.artifacts.find(isGrepResult);

  // A search whose data is not the shape the tool declares (a stored run, a changed tool) gets no
  // preview, only its summary line: drawing must not throw.
  if (search) {
    const parsed = searchShape.safeParse(search);

    return parsed.success ? searchPreview(parsed.data) : undefined;
  }

  const read = readShape.safeParse(params.artifacts.find(isFileRead));

  if (read.success) return readPreview({ content: params.content, read: read.data });
  if (!params.runsCommand) return undefined;

  const lines = outputLines(params.content);

  if (lines.length === 0) return undefined;

  const rows = lines.slice(-PREVIEW_TAIL_LINES);

  return { kind: 'tail', heading: undefined, rows, hidden: lines.length - rows.length };
}
