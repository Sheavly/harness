import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { OLD_COMMAND, OLD_OUTPUT } from './testing.constants.js';

const CONTEXT = {
  reason: 'waiting for the build',
  startedAt: 10,
  durationMs: 10,
  userMessagesSinceStart: 0,
};

/** A task snapshot as the first versions wrote it: every key a current one has, but `kind`. */
const OLD_TASK = {
  id: 'task-7',
  command: OLD_COMMAND,
  description: 'Build the project',
  status: 'completed',
  startedAt: 10,
  endedAt: 20,
  exitCode: 0,
  output: OLD_OUTPUT,
};

/** The two persistent notices that carried a task snapshot, in the shapes the first versions stored. */
function oldNotices(): object[] {
  const finished = { kind: 'task-finished', task: OLD_TASK, context: CONTEXT };

  return [
    finished,
    { kind: 'tasks-finished', reason: 'waiting', notices: [finished], context: CONTEXT },
  ];
}

/**
 * Test-only: adds the old-shape notices to the end of the history log `file` (a conversation's
 * `history.jsonl` or a sub-agent's `<session>.history.jsonl`), numbered after the records it has.
 * Returns how many records it added.
 */
export async function appendOldNotices(params: { file: string }): Promise<number> {
  const { file } = params;
  const before = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '').length;
  const records = oldNotices().map((notice, index) => ({
    seq: before + index,
    entry: { role: 'notice', notice, at: 30 + index },
  }));

  await appendFile(file, records.map((record) => `${JSON.stringify(record)}\n`).join(''));

  return records.length;
}

/**
 * Test-only: cuts the history log `file` back to the entries before its first notice, as a crash
 * leaves a conversation whose sub-agent ended before its report reached the history: the report is
 * then owed, and a reopen reads it back from the sub-agent's own history.
 */
export async function cutBeforeFirstNotice(params: { file: string }): Promise<void> {
  const { file } = params;
  const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');
  const first = lines.findIndex((line) => line.includes('"role":"notice"'));

  if (first === -1) throw new Error('the history holds no notice to cut before');

  await writeFile(
    file,
    lines
      .slice(0, first)
      .map((line) => `${line}\n`)
      .join(''),
  );
}
