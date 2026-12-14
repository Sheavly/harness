import { UsageError } from '../errors/cli.errors.js';
import { DEV_SERVER_FLAG, NO_OPEN_FLAG, WEB_USAGE_HINT } from './web.constants.js';
import type { WebArgs } from './web.types.js';

/**
 * Reads `--no-open` and `--dev-server <url>`, each at most once, and refuses anything else with a
 * `UsageError`. The messages do not repeat an argument: it could be something pasted by mistake.
 */
export function parseWebArgs(args: readonly string[]): WebArgs {
  let open = true;
  let devServer: string | undefined;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];

    if (arg === NO_OPEN_FLAG && open) {
      open = false;
    } else if (arg === DEV_SERVER_FLAG && devServer === undefined) {
      index += 1;
      devServer = args[index];

      if (devServer === undefined || devServer.startsWith('-')) {
        throw new UsageError(`"sheavly web ${DEV_SERVER_FLAG}" needs a URL. ${WEB_USAGE_HINT}`);
      }
    } else {
      throw new UsageError(
        `"sheavly web" takes ${NO_OPEN_FLAG} and ${DEV_SERVER_FLAG} <url>, each once, and nothing else. ${WEB_USAGE_HINT}`,
      );
    }
  }

  return { open, devServer };
}
