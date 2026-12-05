/**
 * Compares the two ways a stored conversation is reopened: from its stream (how an earlier release
 * kept it, read only) and from its channels (how it is kept now), on a COPY of a workspace's folder
 * that holds the conversation. A conversation made by this release has no stream to compare:
 *
 *   mkdir -p /tmp/copy/conversations && cp -r <workspace folder>/conversations/<id> /tmp/copy/conversations/
 *   npx tsx --conditions=@sheavly/source apps/backend/src/compare-restores.ts /tmp/copy <id>
 *
 * It prints `equal` or `different`, the names of the fields that differ, counts, how many agent nodes
 * have no session id and the bytes each restore read: never what the conversation says. It writes
 * nothing, and refuses a folder under `~/.sheavly` or `SHEAVLY_HOME`, and a copy that holds a
 * symbolic link (`cp -r` copies links as links, and the store would follow one): compare a copy.
 * Exit code 0 when equal, 1 only when different, 2 for a wrong call, a refusal or an error, each
 * with one line on stderr and no stack. `runCompareRestores` (`restore-compare/`) does the work.
 */
import { runCompareRestores } from './restore-compare/run-compare-restores.helper.js';

const outcome = await runCompareRestores({ args: process.argv.slice(2), env: process.env });

process.stdout.write(outcome.stdout);
process.stderr.write(outcome.stderr);
process.exitCode = outcome.exitCode;
