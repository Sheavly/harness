import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { closedSubAgentRun } from '../../testing/closed-sub-agent-run.fake.js';
import { appendOldNotices, cutBeforeFirstNotice } from '../../testing/old-notice-history.fake.js';
import { reopenedOver } from '../../testing/reopened-over.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';
import { OLD_COMMAND } from '../../testing/testing.constants.js';

// A conversation stored by an earlier version holds notices whose task snapshot names no kind. It
// reopens with its history, and the model is sent the notice as it always was.

const runs = useSubAgentRuns();

const closedRun = async () => closedSubAgentRun(runs);

describe('reopening a conversation whose history holds notices of an old shape', () => {
  it('opens with its history, and the model is sent the notice', async () => {
    const { run, home, mainHistory } = await closedRun();

    await appendOldNotices({ file: mainHistory });

    const { backend, sent, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"task-finished"');
    expect(messages).toContain(OLD_COMMAND);
    expect(messages).toContain('Reading the notes.');

    await ranPrompt({ client: backend.client, id: run.id, text: 'And now?' });

    expect(sent.filter((text) => text.includes(OLD_COMMAND))).not.toHaveLength(0);
    expect(sent.join('')).toContain('harness-notice kind=\\"task-finished\\"');
    expect(backend.logged.join('\n')).not.toContain('api.request_failed');
    await backend.conversations.closeAll();
  });

  it('rewrites the old notices at the first access, once, and keeps the original beside the history', async () => {
    const { run, home, mainHistory } = await closedRun();

    await appendOldNotices({ file: mainHistory });

    const original = await readFile(mainHistory, 'utf8');
    const { backend, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"task-finished"');
    expect(await readFile(`${mainHistory}.before-5`, 'utf8')).toBe(original);
    expect(await readFile(mainHistory, 'utf8')).toContain('"kind":"task"');
    await backend.conversations.closeAll();
  });

  it('still reads them at read time when the chain has not rewritten the history: the reader keeps its mapping', async () => {
    const { run, home, mainHistory } = await closedRun();

    await appendOldNotices({ file: mainHistory });
    // A conversation the chain does not reach (stamped past it, as a stuck one is left) keeps its old notices.
    await writeFile(path.join(path.dirname(mainHistory), 'format.json'), '{"version":5}\n');

    const { backend, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"task-finished"');
    expect(messages).toContain(OLD_COMMAND);
    expect(await readFile(mainHistory, 'utf8')).not.toContain('"kind":"task"');
    await backend.conversations.closeAll();
  });

  it('reads the report a sub-agent owes from its history, whatever shape the notices in it have', async () => {
    const { run, home, mainHistory, agentHistory } = await closedRun();

    await cutBeforeFirstNotice({ file: mainHistory });
    await appendOldNotices({ file: agentHistory });

    const { backend, status, messages } = await reopenedOver({ ...run, home });

    expect(status).toBe(200);
    expect(messages).toContain('"kind":"agent-report"');
    expect(messages).toContain('Child finished.');
    expect(messages).not.toContain('"outcome":"interrupted"');
    await backend.conversations.closeAll();
  });
});
