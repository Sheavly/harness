/**
 * The cap on idle sub-agents reaches the host from the backend: an extension that starts
 * sub-agents sees the least recently active one closed once an agent keeps more than the cap.
 */
import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { scopeProbe } from '../../testing/scope-probe.fake.js';

const open = useBackendRuns();
const SUB_AGENTS_STARTED = 3;

/** A run whose probe starts `SUB_AGENTS_STARTED` sub-agents under the main session, all idle. */
async function runWithIdleSubAgents(maxIdleSubAgents: number | undefined) {
  const probe = scopeProbe({ name: 'alpha' });
  const harness = await open({ extensions: [probe.extension], maxIdleSubAgents });
  const agents = Array.from({ length: SUB_AGENTS_STARTED }, (_, index) =>
    probe.scopes().child.startChild({
      parentId: harness.mainSession.id,
      startedByCall: callIdSchema.parse(`call-${String(index)}`),
      title: `agent ${String(index)}`,
    }),
  );

  for (const { id } of agents) harness.sessions.idle({ id, outcome: 'completed' });

  // The cap is kept right after the idle, not inside the registry's announcement of it.
  await Promise.resolve();

  return { harness, agents };
}

describe('the cap on idle sub-agents, from the backend’s option to the host', () => {
  it('closes the least recently active ones past the cap', async () => {
    const { harness, agents } = await runWithIdleSubAgents(1);

    expect(agents.map(({ id }) => harness.sessions.isReleased(id))).toEqual([true, true, false]);
  });

  it('closes none with the cap off (0) or not given', async () => {
    for (const cap of [0, undefined]) {
      const { harness, agents } = await runWithIdleSubAgents(cap);

      expect(agents.some(({ id }) => harness.sessions.isReleased(id))).toBe(false);
    }
  });
});
