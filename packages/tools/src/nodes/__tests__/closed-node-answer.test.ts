import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { CLOSED_NODE_REASONS } from '@sheavly/runtime/nodes/nodes.constants';
import { closedNodeWorld } from '../../testing/closed-nodes.fake.js';
import { closedNodePrompt, missingNodeMessage } from '../nodes.prompt.js';

const TOOLS = ['inspect', 'control'] as const;

describe.each(CLOSED_NODE_REASONS)('a sub-agent the host closed for %s', (reason) => {
  describe.each(TOOLS)('asked through %s', (tool) => {
    it('tells its owner the fixed sentence for the reason, without its title', async () => {
      const w = closedNodeWorld();
      const id = w.closeChildOf({ parent: w.owner, reason, lineage: [w.owner, w.main] });
      const answer = await w.answer({ as: w.owner, tool, id });

      expect(answer).toContain(closedNodePrompt({ id, reason }));
      expect(answer).toContain('search_history');
      expect(answer).toContain('start_agent');
      expect(answer).not.toContain('readable');
      expect(answer).not.toContain(w.closedTitle);
    });

    it('tells an ancestor of the owner the same', async () => {
      const w = closedNodeWorld();
      const id = w.closeChildOf({ parent: w.owner, reason, lineage: [w.owner, w.main] });
      const answer = await w.answer({ as: w.main, tool, id });

      expect(answer).toContain(closedNodePrompt({ id, reason }));
    });

    it('tells another branch the generic answer', async () => {
      const w = closedNodeWorld();
      const id = w.closeChildOf({ parent: w.owner, reason, lineage: [w.owner, w.main] });

      expect(await w.answer({ as: w.beside, tool, id })).toContain(missingNodeMessage(id));
    });
  });
});

describe.each(TOOLS)('an id that is not a closed sub-agent of the caller, through %s', (tool) => {
  it('is answered generically for a node that is still live', async () => {
    const w = closedNodeWorld();
    const id = w.recordLive('idle_time');
    const answer = await w.answer({ as: w.owner, tool, id });

    expect(answer).toContain(missingNodeMessage(id));
  });

  it('is answered generically for an id that never was', async () => {
    const w = closedNodeWorld();
    const id = nodeIdSchema.parse('zz9');

    expect(await w.answer({ as: w.owner, tool, id })).toContain(missingNodeMessage(id));
  });

  it('is answered generically for a released node that was not recorded', async () => {
    const w = closedNodeWorld();
    const id = w.closeChildOf({ parent: w.owner, lineage: [w.owner, w.main] });

    expect(await w.answer({ as: w.owner, tool, id })).toContain(missingNodeMessage(id));
  });
});
