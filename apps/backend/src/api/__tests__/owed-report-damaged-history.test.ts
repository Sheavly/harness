import { readFile, rm } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { damageHistory, makeUnreadable } from '../../testing/damaged-history.fake.js';
import { reopenedOwing, runOwingAReport as owingARun } from '../../testing/reopened-over.fake.js';
import { storedProblemLines } from '../../testing/stored-problem-lines.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';
import type { HistoryDamage } from '../../testing/testing.types.js';

// A completed sub-agent whose report never reached the main history owes it, and a reopen reads it
// back from the sub-agent's own history. When that history cannot be read, the reopen must never
// store a notice that is wrong: a history that proves itself damaged is told as such, one that
// merely failed to be read is tried again at the next reopen.

const runs = useSubAgentRuns();

const UNREADABLE_NOTE = 'its stored history could not be read';

const runOwingAReport = async () => owingARun(runs);
const reopened = reopenedOwing;

const reportsIn = (text: string) => text.split('"kind":"agent-report"').length - 1;

describe('reopening a conversation whose completed sub-agent owes a report it cannot be read for', () => {
  it('delivers the real report when the sub-agent’s history reads fine', async () => {
    const owing = await runOwingAReport();
    const { backend, messages } = await reopened(owing);

    expect(messages).toContain('Child finished.');
    expect(messages).toContain('"outcome":"completed"');
    await backend.conversations.closeAll();
  });

  // A missing file for a sub-agent the tree says completed is indistinguishable from one that
  // never wrote, so it reads as empty and is not told as lost. The second case pins that decision.
  it.each<[string, (file: string) => Promise<void>]>([
    ['wrote no history', async (file) => damageHistory({ file, damage: 'emptied' })],
    ['has a history file that is missing', async (file) => rm(file)],
  ])('says a sub-agent that %s was interrupted, with an empty report', async (_what, change) => {
    const owing = await runOwingAReport();

    await change(owing.agentHistory);

    const { backend, messages } = await reopened(owing);

    expect(messages).toContain('"outcome":"interrupted","report":""');
    expect(messages).not.toContain(UNREADABLE_NOTE);
    await backend.conversations.closeAll();
  });

  // A line past the line limit is damage the history step cannot work around (it cannot read the
  // line to look for a notice in it), so the chain refuses the conversation: it does not open.
  it('refuses the conversation, answering 507 storage_failed, when a sub-agent history has a line past the limit', async () => {
    const owing = await runOwingAReport();

    await damageHistory({ file: owing.agentHistory, damage: 'long_line' });

    const { backend, status } = await reopened(owing);

    expect(status).toBe(507);
    await backend.conversations.closeAll();
  });

  it.each<HistoryDamage>(['malformed_record', 'not_json', 'seq_gap'])(
    'says the report is lost, not that the sub-agent was interrupted, when its history has a %s',
    async (damage) => {
      const owing = await runOwingAReport();

      await damageHistory({ file: owing.agentHistory, damage });

      const { backend, status, messages } = await reopened(owing);

      expect(status).toBe(200);
      expect(reportsIn(messages)).toBe(1);
      expect(messages).toContain('"outcome":"failed"');
      expect(messages).toContain(UNREADABLE_NOTE);
      expect(messages).not.toContain('"outcome":"interrupted"');
      expect(messages).not.toContain('Child finished.');

      // The sub-agent stayed idle, so the reopen also tried to go on with it: that is told too.
      const { lines, text } = await storedProblemLines({ folder: owing.conversation, count: 2 });

      expect(lines.find(({ code }) => code === 'agent_report_lost')).toMatchObject({
        level: 'warn',
        conversationId: owing.run.id,
        sessionId: owing.session,
      });
      expect(lines.find(({ code }) => code === 'agent_history_unreadable')).toMatchObject({
        level: 'warn',
        sessionId: owing.session,
      });
      expect(text).not.toContain('this line is not json');
      expect(text).not.toContain(owing.home);
      await backend.conversations.closeAll();
    },
    60_000,
  );

  it('stores no notice for a history that fails to be read, and delivers the real report once it can be', async () => {
    const owing = await runOwingAReport();
    const restore = await makeUnreadable(owing.agentHistory);
    const first = await reopened(owing);

    expect(first.status).toBe(200);
    expect(reportsIn(first.messages)).toBe(0);
    expect(first.messages).not.toContain(UNREADABLE_NOTE);

    const { lines } = await storedProblemLines({ folder: owing.conversation, count: 2 });

    expect(lines.find(({ code }) => code === 'agent_report_owed')).toMatchObject({
      level: 'warn',
      sessionId: owing.session,
    });
    expect(lines.map(({ code }) => code)).toContain('agent_history_unreadable');

    await first.backend.conversations.closeAll();

    expect(reportsIn(await readFile(owing.mainHistory, 'utf8'))).toBe(0);

    await restore();

    const second = await reopened(owing);

    expect(reportsIn(second.messages)).toBe(1);
    expect(second.messages).toContain('Child finished.');
    expect(second.messages).toContain('"outcome":"completed"');
    await second.backend.conversations.closeAll();
  });
});
