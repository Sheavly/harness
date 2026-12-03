import { ReplayOptionError } from '../errors/replay.errors.js';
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
 * A `--from` value: a channel's cursor (`s40`, or `b120` for bytes) or, for a conversation stored
 * as an old stream, a `seq` (`40`). Which one the conversation takes is checked once its folder is
 * known; a value that is neither is refused here.
 */
function fromOf(value: string): string {
  if (/^[sb]?\d+$/.test(value)) return value;

  throw new ReplayOptionError(
    `--from takes a channel cursor such as s40, or a seq, a whole number, for a conversation stored as a stream (got "${value}")`,
  );
}

/**
 * The replay command line, parsed. Throws `ReplayOptionError` for a missing target, an unknown
 * option, an option without a usable value, or `--node` with `--session`, so a typo never replays
 * something else.
 */
export function parseReplayArgs(argv: readonly string[]): ReplayOptions {
  const words: string[] = [];
  const options: {
    json: boolean;
    summary: boolean;
    from?: string;
    node?: string;
    session?: string;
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
      case '--from':
        options.from = fromOf(valueAfter({ argv, index }));
        index++; // the value is read
        break;
      case '--node':
        options.node = valueAfter({ argv, index });
        index++;
        break;
      case '--session':
        options.session = valueAfter({ argv, index });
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

  if (options.node !== undefined && options.session !== undefined) {
    throw new ReplayOptionError(
      '--node and --session do not go together: --node is for a conversation stored as channels, --session for one stored as a stream',
    );
  }

  return { target, ...options };
}
