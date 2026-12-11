import { collapsedChange } from '../changes/changes-text.utils.js';
import { collapsedFailure } from '../failures/failures-text.utils.js';
import { collapsedStepOutput } from '../outputs/step-output-text.utils.js';
import { bold } from './style.utils.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { DEFAULT_LOOK_COLUMNS } from './render.constants.js';
import type { Look } from './render.types.js';
import { resultRow } from './result-row.utils.js';

/**
 * A sub-agent's indent less its first level: a direct sub-agent's lines are drawn flush with a
 * step's (the screen moves every line of the look in by `HARNESS_INDENT_COLUMNS`).
 */
const nested = (indent: string) => indent.slice(2);

/** The small text a sub-agent's card ends with when its model's name is known: ` · <name>`. */
const onModel = (model: string | undefined) => (model === undefined ? '' : ` · ${model}`);

/** Everything the chat look says except how it shows a file change, a failure or an output. */
function stepsOf(params: {
  palette: Palette;
  columns: () => number;
}): Omit<Look, 'fileChange' | 'failure' | 'output'> {
  const { palette, columns } = params;
  const { paint } = palette;

  return {
    // A blank line between the reply and the steps around it, in both directions.
    gap: ({ from, to, lineOpen }) => {
      if (from === undefined || from === to) return '';
      if (to === 'reply') return '\n';

      return lineOpen ? '\n\n' : '\n';
    },
    pairSteps: true,
    previewsOutput: true,
    marksFailedCommands: true,
    toolStarted: ({ description, command }) =>
      `${bold('⏺')} ${description}${command ? paint.text.secondary(`  $ ${command}`) : ''}\n`,
    parallel: () => '',
    toolResult: ({ ok, label, detail, seconds }) => {
      const time = paint.text.secondary(`· ${seconds}`);
      const mark = ok ? paint.status.success('✓') : paint.status.error('✗');
      const text = ok ? `${label}${detail}` : paint.status.error(`${label}${detail}`);

      return resultRow({
        lead: `  ${paint.text.secondary('⎿')} ${mark} `,
        text: `${text} ${time}`,
        columns: columns(),
      });
    },
    tooLarge: ({ tool, eventType }) =>
      `  ${paint.text.secondary('⎿')} ${paint.status.warning(`⚠ ${tool === undefined ? `a ${eventType} event` : `the result of ${tool}`} was too large to show`)}\n`,
    taskRunning: ({ label, id }) =>
      `  ${paint.text.secondary('⎿ ↻')} ${label}running in background as ${id}\n`,
    taskCompleted: ({ ok, id, status, exit, elapsed, command, output }) => {
      const mark = ok ? paint.status.success('✓') : paint.status.error('✗');
      const head = `${mark} ${id} ${status}${exit} ${paint.text.secondary(`· ${elapsed} · $ ${command}`)}\n`;

      return output ? `${head}  ${paint.text.secondary(`⎿ ${output}`)}\n` : head;
    },
    steer: (firstLine) => `${paint.status.warning('✉')} steer: ${firstLine}\n`,
    contextAdded: ({ hook, chars }) =>
      paint.text.secondary(`＋ ${hook} added context (${chars} chars)\n`),
    modelInputChanged: ({ hook, added, removed, edited }) =>
      paint.text.secondary(
        `± ${hook} changed this call's messages (+${added} −${removed} ~${edited})\n`,
      ),
    summaryStarted: () => paint.text.secondary('… Summarizing\n'),
    summaryDone: ({ tokensBefore, tokensAfter }) =>
      paint.text.secondary(`✓ Summarized chat (${tokensBefore} → ${tokensAfter} tokens)\n`),
    // The cause is stored in the stream and shown in the plain log, not here: a person in the chat
    // needs to know the chat carries on, not a model's internal error.
    summaryFailed: ({ cancelled }) =>
      cancelled
        ? ''
        : paint.text.secondary('… Could not shorten the conversation this time, carrying on\n'),
    runFailed: (error) => paint.status.error(`✗ Model run failed: ${error}\n`),
    hookFailed: ({ hook, handler, error }) =>
      paint.status.error(`✗ hook ${hook} failed in ${handler}: ${error}\n`),
    storageFailed: (error) =>
      paint.status.error(`✗ This chat could not be saved: ${error}\n  The next prompt retries.\n`),
    serverRestarted: (text) => paint.status.warning(`${text}\n`),
    // The provider's error text is stored in the stream and shown in the plain log, not here.
    modelConnection: (connection) => {
      if (connection.state === 'restored') return paint.status.success('✓ Reconnected\n');

      if (connection.state === 'offline') {
        return paint.status.warning(
          '… Reconnecting… no internet connection, waiting for it to come back · Ctrl+C to stop\n',
        );
      }

      return paint.status.warning(
        `… The model provider is not responding, retrying (${connection.attempt}/${connection.retries})\n`,
      );
    },
    extensionEvent: ({ extension, text }) =>
      `${paint.identity.extension('⬡')} ${paint.text.secondary(`${extension}: ${text}`)}\n`,
    turnEnd: () => '',
    awaitingTasks: (count) =>
      paint.text.secondary(`… waiting for ${count} background task(s) · Ctrl+C to stop\n`),
    done: ({ reason }) => {
      if (reason === 'interrupted') return paint.text.secondary('■ stopped\n');
      if (reason === 'max_turns') return paint.status.warning('⚠ stopped at the turn limit\n');

      if (reason === 'max_tokens') {
        return paint.status.warning(
          '⚠ stopped at the output-token limit; the reply is incomplete\n',
        );
      }

      if (reason === 'context_window_exceeded') {
        return paint.status.warning(
          '⚠ stopped at the context limit; reduce the conversation or start a new one\n',
        );
      }

      return '';
    },
    // `indent` is two columns per level with the main agent's children at one level; a direct
    // sub-agent's lines sit at column 0 like any step, and each level deeper is two more.
    subAgentStarted: ({ indent, title, model }) =>
      `${nested(indent)}${paint.identity.agent('◆')} ${title} ${paint.text.secondary(`started${onModel(model)}`)}\n`,
    subAgentStatus: ({ indent, title, status }) =>
      `${nested(indent)}  ${paint.text.secondary(`⎿ ${title}: ${status}`)}\n`,
    subAgentEnded: ({ indent, title, state }) =>
      `${nested(indent)}${paint.identity.agent('◆')} ${title} ${state === 'completed' ? paint.status.success(state) : paint.status.warning(state)}\n`,
    subAgentRows: {
      running: ({ indent, title, taskId, model }) =>
        `${nested(indent)}${paint.identity.agent('◆')} ${title} ${paint.text.secondary(`· running as ${taskId}${onModel(model)}`)}\n`,
      // The task's id is on both rows, so sub-agents with one title can be told apart.
      finished: ({ indent, title, taskId, elapsed, output }) => {
        const head = `${nested(indent)}${paint.identity.agent('◆')} ${title} ${paint.text.secondary('·')} ${paint.status.success('completed')} ${paint.text.secondary(`${taskId} · ${elapsed}`)}\n`;

        return output ? `${head}${nested(indent)}  ${paint.text.secondary(`⎿ ${output}`)}\n` : head;
      },
    },
    // The kind is the small label, so a title cannot pass for a built-in's.
    extensionNode: ({ kind, title, state, status, preview }) => {
      const colour = {
        // Working is not an outcome: it takes no colour, so no state shares one with a meaning.
        running: (text: string) => text,
        idle: paint.text.secondary,
        completed: paint.status.success,
        failed: paint.status.error,
        cancelled: paint.status.warning,
        lost: paint.status.warning,
      }[state];
      const detail = [status, preview].filter((part) => part !== '').join(' · ');

      return `${paint.identity.extension('⬡')} ${title} ${paint.text.secondary(`[${kind}]`)} ${colour(state)}${detail === '' ? '' : paint.text.secondary(` · ${detail}`)}\n`;
    },
  };
}

/**
 * What a person reading a conversation wants: the reply as plain text, and what the run did
 * around it kept small and dim, one line per step. Counts, ids and the loop's bookkeeping, which
 * the log look prints, are left out; a problem (a failure, a limit) is shown in colour. A file
 * change, and a failure with more to say than its line, is one collapsed line each; `/changes`,
 * `/errors` and Ctrl+O show them in full. A command's last lines and a search's first matches sit
 * under their step, cut to `columns`; `/output` shows the rest. Its lines start at column 0 here:
 * the screen draws them two columns in, so it gives `columns` as the terminal's width less that
 * (`harnessColumns`). Coloured by `palette`, the default theme's if none.
 */
export function createChatLook(params: { palette?: Palette; columns?: () => number } = {}): Look {
  const { palette = defaultPalette, columns = () => DEFAULT_LOOK_COLUMNS } = params;

  return {
    ...stepsOf({ palette, columns }),
    fileChange: (edit) => collapsedChange({ edit, palette }),
    failure: (failure) => collapsedFailure({ failure, palette }),
    output: (preview) => collapsedStepOutput({ preview, columns: columns(), palette }),
  };
}
