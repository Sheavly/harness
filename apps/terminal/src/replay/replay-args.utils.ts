import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import { ReplayOptionError } from '../errors/replay.errors.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { ReplayOptions } from './replay.types.js';

/** The value after `flag` at `index`, or an error saying the flag needs one. */
function valueAfter(params: { argv: readonly string[]; index: number }): string {
  const { argv, index } = params;
  const value = argv[index + 1];

  if (value === undefined || value.startsWith('--')) {
    throw new ReplayOptionError(`${argv[index] ?? 'The option'} needs a value`);
  }

  return value;
}

/**
 * A `--from` value: a channel's cursor (`s40`, or `b120` for bytes). Which kind the channel takes
 * is checked once its folder is known; a value that is not a cursor is refused here.
 */
function fromOf(value: string): string {
  if (/^[sb]\d+$/.test(value)) return value;

  throw new ReplayOptionError(
    `--from takes a channel cursor such as s40, or b120 for a command's bytes (got "${value}")`,
  );
}

/**
 * Refuses `--step` where it has nothing to show or would show it wrongly: it draws the views as
 * text, so `--json` (entries as they are) and `--summary` (no drawing) do not take it; a view's
 * state is folded from the start of the views channel, so `--from` would begin in the middle of
 * one; and with `--node` it takes the views channel only, the one channel it draws changes of.
 */
function checkStepOptions(options: {
  json: boolean;
  summary: boolean;
  from?: string;
  node?: string;
  step?: true;
}): void {
  if (options.step !== true) return;

  if (options.json) {
    throw new ReplayOptionError('--step draws the views as text: it cannot go with --json');
  }

  if (options.summary) {
    throw new ReplayOptionError('--step draws the views as text: it cannot go with --summary');
  }

  if (options.from !== undefined) {
    throw new ReplayOptionError(
      '--step follows each view from its first entry: it cannot go with --from',
    );
  }

  if (options.node !== undefined && options.node !== VIEWS_CHANNEL_NAME) {
    throw new ReplayOptionError(
      `--step shows changes of views: use it with --node ${VIEWS_CHANNEL_NAME}, or with no --node (got --node ${plainTerminalText(options.node)})`,
    );
  }
}

/**
 * The replay command line, parsed. Throws `ReplayOptionError` for a missing target, an unknown
 * option or an option without a usable value, so a typo never replays something else.
 */
export function parseReplayArgs(argv: readonly string[]): ReplayOptions {
  const words: string[] = [];
  const options: {
    json: boolean;
    summary: boolean;
    from?: string;
    node?: string;
    step?: true;
  } = { json: false, summary: false };

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index] ?? '';

    switch (arg) {
      case '--json':
        options.json = true;
        break;
      case '--summary':
        options.summary = true;
        break;
      case '--step':
        options.step = true;
        break;
      case '--from':
        options.from = fromOf(valueAfter({ argv, index }));
        index++; // the value is read
        break;
      case '--node':
        options.node = valueAfter({ argv, index });
        index++;
        break;
      default:
        if (arg.startsWith('--')) throw new ReplayOptionError(`Unknown option ${arg}`);
        words.push(arg);
    }
  }

  const [target, ...extra] = words;

  if (target === undefined || extra.length > 0) {
    throw new ReplayOptionError('Replay takes one conversation folder or workbook run');
  }

  checkStepOptions(options);

  return { target, ...options };
}
