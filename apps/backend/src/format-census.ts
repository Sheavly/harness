/**
 * Counts how many stored conversations are in each stored form, read only, over a home, a
 * workspace folder or a folder of conversations (a copy is best, but nothing is written, so a
 * home that is in use can be looked at):
 *
 *   npx tsx --conditions=@sheavly/source apps/backend/src/format-census.ts <folder> [--json]
 *
 * It prints counts only, never what a conversation says and never a path: the conversations per
 * format version (stamped, or inferred when there is no version file), how many are below the
 * version this code reads and which step a step's own check says the chain stops before (the real
 * steps' `applies` and `satisfied`, asked in the runner's order over a view of the files that throws
 * on every write), how many have no usable tree (and of those how many have a stream), how many
 * have a stream, how many are half forms, how many are newer than the code, how many are live, and
 * how many folders it did not read (a link, a special file, an entry it cannot open: counted apart
 * with a closed code and never followed). The ids of the stuck and the unreadable ones are listed,
 * capped. It opens no store, so no migration step runs. Exit code 0 whatever it finds, 2 for a
 * wrong call, a folder with no conversation folders, or a failure (one line, the error's name and
 * its OS code). `--json` prints the counts object. `runFormatCensus` (`format-census/`) does the
 * work.
 *
 * "stuck: 0" does not prove every conversation will become current: the run of a step and the check
 * of its result, a step after one that is still to run (the index and history steps are asked
 * anyway), a conversation a running process let through, and the failure of the optional index step
 * are not checked, and the report says so (`notChecked`).
 */
import { runFormatCensus } from './format-census/run-format-census.helper.js';

const outcome = await runFormatCensus(process.argv.slice(2));

process.stdout.write(outcome.stdout);
process.stderr.write(outcome.stderr);
process.exitCode = outcome.exitCode;
