import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { ranPrompt } from '../../testing/channel-run.fake.js';
import { damageHistory, makeUnreadable } from '../../testing/damaged-history.fake.js';
import { reopenedOwing, runOwingAReport } from '../../testing/reopened-over.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';

// The first prompt after a reopen must not wait on, expect or count the report a sub-agent still
// owes: it is answered, the model is not told of a report that was not written, and the report
// reaches it once a later reopen can read it.

const runs = useSubAgentRuns();

const NOTICE = 'harness-notice kind=\\"agent-report\\"';
const UNREADABLE_NOTE = 'its stored history could not be read';
const REAL_REPORT = 'Child finished.';

const countOf = (text: string, part: string) => text.split(part).length - 1;

type Reopened = Awaited<ReturnType<typeof reopenedOwing>>;

/** The bodies of the model requests a prompt to the reopened conversation made. */
async function promptedWith(params: { reopened: Reopened; id: ConversationId; text: string }) {
  const { reopened, id, text } = params;
  const before = reopened.sent.length;

  await ranPrompt({ client: reopened.backend.client, id, text });

  return reopened.sent.slice(before).join('\n');
}

describe('the first prompt after a reopen that left a sub-agent’s report owed', () => {
  it('is answered without the report, and the report reaches the prompt after the next reopen', async () => {
    const owing = await runOwingAReport(runs);
    const { id } = owing.run;
    const restore = await makeUnreadable(owing.agentHistory);
    const first = await reopenedOwing(owing);

    expect(first.status).toBe(200);

    const sent = await promptedWith({ reopened: first, id, text: 'Where are we?' });

    expect(sent).toContain('Where are we?');
    expect(sent).not.toContain(NOTICE);
    expect(sent).not.toContain(REAL_REPORT);
    expect(sent).not.toContain(UNREADABLE_NOTE);
    expect(sent).not.toContain('is running');
    expect(sent).not.toContain('still running');
    expect(first.backend.logged.join('\n')).not.toContain('api.request_failed');
    expect(await (await first.backend.call(`/conversations/${id}/messages`)).text()).not.toContain(
      '"kind":"agent-report"',
    );
    await first.backend.conversations.closeAll();

    expect(countOf(await readFile(owing.mainHistory, 'utf8'), '"kind":"agent-report"')).toBe(0);

    await restore();

    const second = await reopenedOwing(owing);
    const later = await promptedWith({ reopened: second, id, text: 'And now?' });

    expect(countOf(later, NOTICE)).toBe(1);
    expect(later).toContain(REAL_REPORT);
    await second.backend.conversations.closeAll();
  }, 60_000);
});

describe('the first prompt after a reopen that found a sub-agent’s history damaged', () => {
  it('holds the fixed text once, and a later prompt, even after another reopen, holds it still once', async () => {
    const owing = await runOwingAReport(runs);
    const { id } = owing.run;

    await damageHistory({ file: owing.agentHistory, damage: 'not_json' });

    const first = await reopenedOwing(owing);
    const sent = await promptedWith({ reopened: first, id, text: 'Where are we?' });

    expect(countOf(sent, NOTICE)).toBe(1);
    expect(countOf(sent, UNREADABLE_NOTE)).toBe(1);
    expect(sent).not.toContain(REAL_REPORT);

    const next = await promptedWith({ reopened: first, id, text: 'And now?' });

    expect(countOf(next, UNREADABLE_NOTE)).toBe(1);
    await first.backend.conversations.closeAll();

    const second = await reopenedOwing(owing);
    const again = await promptedWith({ reopened: second, id, text: 'Once more?' });

    expect(countOf(again, UNREADABLE_NOTE)).toBe(1);
    expect(countOf(await readFile(owing.mainHistory, 'utf8'), '"kind":"agent-report"')).toBe(1);
    await second.backend.conversations.closeAll();
  }, 60_000);
});
