import { truncateToWidth } from '@earendil-works/pi-tui';
import { listRow, squeezeToLine } from '../render/list-row.utils.js';
import { DEFAULT_LOOK_COLUMNS } from '../render/render.constants.js';
import { bold } from '../render/style.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import {
  NO_OUTPUTS_TEXT,
  OUTPUT_ROW_INDENT as INDENT,
  PREVIEW_INDENT_COLUMNS,
  STEP_OUTPUT_FIRST_LINES,
  STEP_OUTPUT_LAST_LINES,
} from './outputs.constants.js';
import type { DrawnStepPreview, KeptStepOutput } from './outputs.types.js';
import { sourceDetailLines, sourcePreviewRows } from './source-rows.utils.js';
import { outputLines } from './step-preview.utils.js';

function hiddenText(preview: DrawnStepPreview): string {
  const { hidden, kind, number } = preview;
  const words = {
    tail: { what: 'earlier', one: 'line', many: 'lines' },
    matches: { what: 'more', one: 'match', many: 'matches' },
    read: { what: 'more', one: 'line', many: 'lines' },
  }[kind];

  return `${hidden} ${words.what} ${hidden === 1 ? words.one : words.many} · /output ${number}`;
}

/**
 * The rows under a step's result that stand for its output: a search's count, then the rows, each
 * cut to `columns` with an `…` so a wide line never wraps under the step, and a marker for what is
 * left out, which `/output` shows. A command's marker comes first (what is cut is above its last
 * lines), a search's last (what is cut is below its first matches). Dim: it is not the reply.
 */
export function collapsedStepOutput(params: {
  preview: DrawnStepPreview;
  columns: number;
  palette?: Palette;
}): string {
  const { preview, columns, palette = defaultPalette } = params;
  const { secondary } = palette.paint.text;
  const room = Math.max(columns - PREVIEW_INDENT_COLUMNS, 1);
  const cut = (row: string) => `${INDENT}${secondary(truncateToWidth(row, room, '…'))}\n`;
  const hidden = truncateToWidth(hiddenText(preview), Math.max(room - 2, 1), '…');
  const marker = preview.hidden > 0 ? `${INDENT}${secondary('▸')} ${secondary(hidden)}\n` : '';
  const heading = preview.heading === undefined ? '' : cut(preview.heading);
  const source = sourcePreviewRows({ preview, room, palette });
  const rows = (source?.map((row) => `${INDENT}${row}\n`) ?? preview.rows.map(cut)).join('');

  return preview.kind === 'tail' ? `${marker}${rows}` : `${heading}${rows}${marker}`;
}

/**
 * What `/output <target>` shows. Nothing typed lists the outputs kept; a number (with or without
 * `#`) shows one in full, its start and its end when it is longer than a screen is worth.
 */
export function stepOutputsText(params: {
  outputs: readonly KeptStepOutput[];
  target: string | undefined;
  /** The width a list entry is cut to; the look's default if none. */
  columns?: number;
  /** The colours it is drawn in; the default theme's if none. */
  palette?: Palette;
}): string {
  const { outputs, target, columns = DEFAULT_LOOK_COLUMNS, palette = defaultPalette } = params;

  if (outputs.length === 0) return NO_OUTPUTS_TEXT;

  if (target === undefined) return outputList({ outputs, columns, palette });

  const number = /^#?(\d+)$/.exec(target)?.[1];

  if (number === undefined) {
    return `${plainTerminalText(target)} is not an output; /output lists them.`;
  }

  const output = outputs.find((candidate) => candidate.number === Number(number));

  if (output === undefined) return `No output #${number}; /output lists them.`;

  return outputDetail({ output, palette });
}

function outputList(params: {
  outputs: readonly KeptStepOutput[];
  columns: number;
  palette: Palette;
}): string {
  const { outputs, columns, palette } = params;
  const { secondary } = palette.paint.text;
  const rows = outputs.map(({ number, title, lines }) =>
    listRow({
      lead: `  ${secondary(`#${number}`)}  `,
      body: squeezeToLine(title),
      tail: secondary(` · ${lines} lines`),
      columns,
    }),
  );

  return [
    `${bold('Command and search output in this chat')}: ${outputs.length}`,
    ...rows,
    secondary('/output #<n> shows one in full.'),
  ].join('\n');
}

function outputDetail(params: { output: KeptStepOutput; palette: Palette }): string {
  const { output, palette } = params;
  const { secondary } = palette.paint.text;
  const head = `${secondary('▾')} ${plainTerminalText(output.title)} ${secondary(`· #${output.number}`)}`;
  // A file's lines keep their blank lines and indentation and are numbered; a command's output is
  // read as text (`outputLines`).
  const lines = output.source
    ? sourceDetailLines({
        content: output.content,
        count: output.lines,
        source: output.source,
        palette,
      })
    : outputLines(output.content);
  const shown = STEP_OUTPUT_FIRST_LINES + STEP_OUTPUT_LAST_LINES;
  const indent = (line: string) => `${INDENT}${line}`;

  if (lines.length <= shown) return [head, ...lines.map(indent)].join('\n');

  const hidden = lines.length - shown;

  return [
    head,
    ...lines.slice(0, STEP_OUTPUT_FIRST_LINES).map(indent),
    `${INDENT}${secondary(`… ${hidden} lines not shown …`)}`,
    ...lines.slice(-STEP_OUTPUT_LAST_LINES).map(indent),
  ].join('\n');
}
