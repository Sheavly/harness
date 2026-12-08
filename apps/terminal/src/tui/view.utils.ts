import { visibleWidth } from '@earendil-works/pi-tui';
import type { RunningTool } from '../render/render.types.js';
import { modelLine, oneLine } from '../render/render.utils.js';
import { bold } from '../render/style.utils.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import type { ApprovalPrompt } from './approval-prompt.service.js';
import type { StatusInfo } from './tui.types.js';
import { approvalLiteral } from './approval-literal.utils.js';
import { concernRows } from './approval-concern.utils.js';
import { hangingRows } from './hanging.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import {
  ECHO_MAX_LINES,
  HARNESS_INDENT_COLUMNS,
  QUEUE_LINE_MAX,
  QUEUE_SHOWN_ROWS,
  REASON_HANG,
  RUNNING_TOOL_MAX,
} from './tui.constants.js';

/** The width a look or a list is drawn to when the screen moves it in by `HARNESS_INDENT_COLUMNS`. */
export function harnessColumns(columns: number): number {
  return Math.max(columns - HARNESS_INDENT_COLUMNS, 1);
}

/**
 * A message the user sent, as the conversation shows it: a blank line, the text after a `›`, and
 * a blank line. A long one (a pasted file) shows its first lines and how many were left out.
 */
export function echoText(params: { text: string; palette?: Palette }): string {
  const { text, palette = defaultPalette } = params;
  const lines = plainTerminalText(text).trim().split('\n');
  const shown = lines.slice(0, ECHO_MAX_LINES);
  const hidden = lines.length - shown.length;
  const body = shown.map((line, index) =>
    index === 0 ? `${bold('›')} ${bold(line)}` : `  ${bold(line)}`,
  );

  if (hidden > 0) body.push(palette.paint.text.secondary(`  … ${String(hidden)} more lines`));

  return ['', ...body, ''].join('\n');
}

/**
 * What the approval question looks like: the command, why it is asked, the options with the
 * picked one marked, and the keys. Nothing is marked until the user moves to a choice, so it is
 * plain which one Enter would answer (none, at first). Given the screen's `columns`, a row that
 * does not fit wraps with a hanging indent (a choice's hint on its own row); without them each is
 * one row, for the screen to wrap.
 */
export function approvalText(params: {
  prompt: ApprovalPrompt;
  palette?: Palette;
  columns?: number;
}): string {
  const { prompt, palette = defaultPalette, columns } = params;
  const { accent, secondary } = palette.paint.text;
  const request = prompt.current;

  if (!request) return '';
  const command = approvalLiteral(request.command);
  const agent = prompt.currentAgent;
  // The id stays in the data for other UIs; only the name is shown here.
  const name = agent ? approvalLiteral(agent.title) : undefined;
  const asker = name ? `${name} (sub-agent) wants to run this command?` : 'Run this command?';

  if (prompt.phase === 'message') {
    return [
      bold(name ? `Skip ${command} (${name})` : `Skip ${command}`),
      'Type what it should do instead, then Enter to send it. Esc goes back.',
    ].join('\n');
  }

  // The command as typed is shown once; a concern repeats it only where it says something else.
  const reasons = request.concerns
    .flatMap((concern) => concernRows({ command: request.command, ...concern }))
    .flatMap(({ indent, text }) => {
      const dim = secondary(text);

      return columns === undefined
        ? [`${' '.repeat(indent)}${dim}`]
        : hangingRows({
            first: ' '.repeat(indent),
            text: dim,
            hang: indent + REASON_HANG - 2,
            columns,
          });
    });
  const choices = prompt.choices.flatMap(({ label, hint }, index) => {
    const picked = prompt.picked === index;
    const choice = {
      prefix: `${picked ? accent('→') : ' '} ${String(index + 1)}. `,
      label: picked ? accent(bold(label)) : label,
      hint: secondary(approvalLiteral(hint)),
    };

    return choiceRows({ choice, columns });
  });
  const waiting = prompt.waiting > 0 ? ` · +${String(prompt.waiting)} more waiting` : '';

  const keys = secondary(
    `↑↓ or 1-${String(prompt.choices.length)} to choose · Enter to confirm · Esc to skip${waiting}`,
  );

  const commandRows =
    columns === undefined
      ? [`  $ ${bold(command)}`]
      : hangingRows({ first: '  $ ', text: bold(command), hang: 4, columns });

  return [
    ...wrapped({ text: bold(asker), columns }),
    ...commandRows,
    ...reasons,
    ...choices,
    ...wrapped({ text: keys, columns }),
  ].join('\n');
}

/** `text` as rows no wider than `columns`, flush left; one row when the width is not known. */
function wrapped(params: { text: string; columns: number | undefined }): string[] {
  const { text, columns } = params;

  return columns === undefined ? [text] : hangingRows({ first: '', text, hang: 0, columns });
}

/**
 * One choice as rows. On one row, label then hint, when it fits `columns` (or when the width is not
 * known). Otherwise the label wraps under its own start and the hint goes on its own dim row,
 * wrapped the same way, so no wrapped line starts flush left under a numbered choice.
 */
function choiceRows(params: {
  choice: { prefix: string; label: string; hint: string };
  columns: number | undefined;
}): string[] {
  const { choice, columns } = params;
  const { prefix, label, hint } = choice;
  const inline = `${prefix}${label}  ${hint}`;

  if (columns === undefined || visibleWidth(inline) <= columns) return [inline];

  const hang = visibleWidth(prefix);

  return [
    ...hangingRows({ first: prefix, text: label, hang, columns }),
    ...hangingRows({ first: ' '.repeat(hang), text: hint, hang, columns }),
  ];
}

/**
 * The lines typed while a prompt runs, waiting their turn, one row each: a row with the count,
 * then the first `QUEUE_SHOWN_ROWS` messages (each one line, escaped) and `… N more` for the rest.
 * A row is cut to the width where it is drawn (`liveLayout`); empty when none wait.
 */
export function queueText(params: { queue: readonly string[]; palette?: Palette }): string {
  const { queue, palette = defaultPalette } = params;

  if (queue.length === 0) return '';

  const shown = queue
    .slice(0, QUEUE_SHOWN_ROWS)
    .map((line) => `  "${modelLine({ text: line, max: QUEUE_LINE_MAX })}"`);
  const rest = queue.length - shown.length;
  const rows = [
    `⏳ ${String(queue.length)} queued`,
    ...shown,
    ...(rest > 0 ? [`  … ${String(rest)} more`] : []),
  ];

  return rows.map((row) => palette.paint.text.secondary(row)).join('\n');
}

/**
 * What the working indicator says about the tools running at `at` (epoch milliseconds): the step
 * and how long it has run, or how many run and how long the oldest has. Plain text, with the
 * seconds floored like the prompt's own clock; undefined when none run.
 */
export function runningToolsText(params: {
  tools: readonly RunningTool[];
  at: number;
}): string | undefined {
  const { tools, at } = params;
  const [oldest] = tools;

  if (oldest === undefined) return undefined;

  const elapsed = Math.floor(Math.max(0, at - oldest.startedAt) / 1000);
  const what =
    tools.length === 1
      ? // The renderer escaped the title when it took it in (`toolTitle`): this only fits the
        // footer's width, and never escapes again, which would treat an escape as new text.
        oneLine({ text: oldest.description, max: RUNNING_TOOL_MAX })
      : `${String(tools.length)} tools`;

  return `⏺ ${what} ${String(elapsed)}s`;
}

/**
 * The state's words; `thinking...` only while working, so waiting for approval keeps its own. A
 * run held on grouped tasks says follow-ups are queued only while the backend's queue holds one.
 */
export function statusLabel(params: {
  state: StatusInfo['state'];
  thinking: boolean | undefined;
  awaitedTasks?: number | undefined;
  queued?: number | undefined;
}): string {
  if (params.state === 'waiting') return 'waiting for you';

  if (params.state === 'awaiting_tasks') {
    const count = params.awaitedTasks ?? 0;
    const waiting = `waiting on ${String(count)} ${count === 1 ? 'task' : 'tasks'}`;

    return (params.queued ?? 0) > 0 ? `${waiting} · follow-ups are queued` : waiting;
  }

  if (params.state === 'working' && params.thinking) return 'thinking...';

  return params.state;
}

/**
 * What runs in the background, as `2 tasks, 1 agent and 1 service running in background`: each
 * kind only when some run, and nothing when none do.
 */
export function backgroundText(params: {
  tasks: number;
  agents: number;
  services: number;
}): string {
  const { tasks, agents, services } = params;
  const count = (n: number, one: string, many: string) =>
    n > 0 ? [`${String(n)} ${n === 1 ? one : many}`] : [];
  const parts = [
    ...count(tasks, 'task', 'tasks'),
    ...count(agents, 'agent', 'agents'),
    ...count(services, 'service', 'services'),
  ];
  const last = parts.pop();

  if (last === undefined) return '';

  return `${parts.length > 0 ? `${parts.join(', ')} and ` : ''}${last} running in background`;
}
