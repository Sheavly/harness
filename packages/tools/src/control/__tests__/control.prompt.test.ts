import { describe, expect, it } from 'vitest';
import {
  continuedAgentPrompt,
  groupedInterruptPrompt,
  interruptedPrompt,
  startedMeanwhilePrompt,
} from '../control.prompt.js';

/** What no model-facing text about a run of a sub-agent says any more: a task id or the old tool. */
const OLD_WORDING = /\bt\d+\b|task_status|background task/;

describe('the control answers that name a run of a sub-agent', () => {
  it('says a message continues an idle sub-agent by its node, with no task named', () => {
    const text = continuedAgentPrompt({ title: 'Reader', id: 'a2' });

    expect(text).toBe(
      'Continuing idle sub-agent "Reader" (node a2): your message is the prompt of its next run, ' +
        'and it keeps what it already read. Its report comes to you automatically, as before: ' +
        "don't poll for it; once you have nothing else to do, end your turn and you will be woken.",
    );
    expect(text).not.toMatch(OLD_WORDING);
  });

  it('says an interrupt gave the correction as the next run, with no task named', () => {
    const text = interruptedPrompt({ title: 'Reader', id: 'a2' });

    expect(text).toBe(
      'Interrupted sub-agent "Reader" (node a2) and gave it your correction as the prompt of its ' +
        'next run. It keeps what it already read. Its report comes to you automatically: ' +
        "don't poll for it; once you have nothing else to do, end your turn and you will be woken.",
    );
    expect(text).not.toMatch(OLD_WORDING);
  });

  it('says no run was started when another run got in first', () => {
    const text = startedMeanwhilePrompt('a2');

    expect(text).toContain('so it was not sent and no run was started for it.');
    expect(text).not.toMatch(OLD_WORDING);
  });

  it('still names await_tasks for a sub-agent held in a group', () => {
    expect(groupedInterruptPrompt('a2')).toContain('part of an await_tasks group');
  });
});
