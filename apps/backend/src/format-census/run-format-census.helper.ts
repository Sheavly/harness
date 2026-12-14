import { stat } from 'node:fs/promises';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { CENSUS_USAGE } from './format-census.constants.js';
import type { CensusOutcome } from './format-census.types.js';
import { unreadableCodeOf } from './format-census.utils.js';
import { parseCensusArgs, reportLines } from './format-census-report.utils.js';
import { scanFormatCensus } from './scan-format-census.helper.js';

/** Whether `folder` is a folder; one that is not there is not. */
async function isFolder(folder: string): Promise<boolean> {
  const found = await stat(folder).catch((caughtError: unknown) => {
    if (isMissingPath(caughtError)) return undefined;
    throw caughtError;
  });

  return found?.isDirectory() === true;
}

/** A call that stopped: one line on stderr, nothing on stdout, exit code 2. */
function stopped(line: string): CensusOutcome {
  return { exitCode: 2, stdout: '', stderr: `${line}\n` };
}

/**
 * What the `format-census` tool does for `args` (its arguments after the command): the usage line
 * and exit code 2 for a wrong call or a folder that is not one; otherwise the census, as lines or
 * (`--json`) as the counts object, and exit code 0 whatever it finds. Reads only.
 */
export async function runFormatCensus(args: readonly string[]): Promise<CensusOutcome> {
  const parsed = parseCensusArgs(args);

  if ('problem' in parsed) return stopped(CENSUS_USAGE);

  try {
    if (!(await isFolder(parsed.folder))) return stopped(`Not a folder: ${CENSUS_USAGE}`);

    const counts = await scanFormatCensus(parsed.folder);

    // Links are not followed, so a folder of links has no conversation folder: say so, not "0".
    if (counts.conversationsFolders === 0) {
      return stopped(`No conversation folders found under ${parsed.folder}`);
    }

    return {
      exitCode: 0,
      stdout: parsed.json ? `${JSON.stringify(counts)}\n` : `${reportLines(counts).join('\n')}\n`,
      stderr: '',
    };
  } catch (caughtError) {
    const name = caughtError instanceof Error ? caughtError.name : 'an error';
    const code = unreadableCodeOf(caughtError);

    // The name and the code only: a message may quote a path.
    return stopped(
      `The census failed (${name}${code === undefined ? '' : ` ${code}`}): nothing was changed`,
    );
  }
}
