import { describe, expect, it } from 'vitest';
import { startedSubAgentPrompt } from '../sub-agent.prompt.js';

describe('startedSubAgentPrompt', () => {
  it('names the node and depth, never a task, and keeps the do-not-poll guidance', () => {
    const text = startedSubAgentPrompt({ title: 'Review', nodeId: 'a2', depth: 2 });

    expect(text).toBe(
      'Started sub-agent "Review" (node a2, depth 2). Its complete report comes to you automatically: ' +
        "don't call await_tasks for it alone; once you have nothing else to do, end your turn and you will be woken. " +
        'Use control with its node id to message, interrupt, cancel or close it.',
    );
  });
});
