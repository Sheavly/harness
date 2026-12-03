import { describe, expect, it } from 'vitest';
import { evidenceOf, scriptedRun } from '../../testing/run-script-channels.fake.js';
import type { Observed, RunExpectation } from '../check.types.js';
import { eventObservations, judgeRun } from '../check.utils.js';

/** What a run shows besides its events, which a check reads from other files: the same on both sides. */
const OTHER = {
  transcript: 'house-rules added context',
  reply: 'Done.',
  outcome: 'completed',
  adapter: 'openai',
};

/** The run as the checks read it, from the events that are its evidence. */
const observedOf = (events: Parameters<typeof eventObservations>[0]): Observed => ({
  ...OTHER,
  ...eventObservations(events),
});

/** Every kind of expectation a check has, each in a form that passes and a form that fails. */
const CASES: [string, RunExpectation, boolean][] = [
  ['toolResults expected and there', { expect: { toolResults: { run_command: ['ok'] } } }, true],
  [
    'toolResults of another tool',
    { expect: { toolResults: { edit_file: ['Edited a.ts'] } } },
    true,
  ],
  [
    'toolResults expected and missing',
    { expect: { toolResults: { run_command: ['nope'] } } },
    false,
  ],
  ['toolResults forbidden and there', { forbid: { toolResults: { run_command: ['ok'] } } }, false],
  [
    'toolResults forbidden and absent',
    { forbid: { toolResults: { run_command: ['nope'] } } },
    true,
  ],
  [
    'toolErrors expected and there',
    { expect: { toolErrors: { read_file: ['File not found'] } } },
    true,
  ],
  [
    'toolErrors forbidden and there',
    { forbid: { toolErrors: { read_file: ['not found'] } } },
    false,
  ],
  [
    'toolErrors of a tool that did not fail',
    { expect: { toolErrors: { edit_file: ['.'] } } },
    false,
  ],
  [
    'toolResults of one tool from the main agent and the sub-agent, in the order they arrived',
    { expect: { toolResults: { run_command: ['ok\nsub ran\nafter'] } } },
    true,
  ],
  [
    'toolResults of one tool in another order',
    { expect: { toolResults: { run_command: ['after\nsub ran'] } } },
    false,
  ],
  [
    'toolErrors of a tool only the sub-agent used',
    { expect: { toolErrors: { grep: ['no match'] } } },
    true,
  ],
  [
    'toolErrors of the sub-agent forbidden',
    { forbid: { toolErrors: { grep: ['no match'] } } },
    false,
  ],
  ['tools only the sub-agent used', { expect: { tools: ['grep'] } }, true],
  [
    'tools expected and used',
    { expect: { tools: ['run_command', 'start_agent', 'read_file'] } },
    true,
  ],
  ['tools expected and not used', { expect: { tools: ['web_search'] } }, false],
  ['tools forbidden and used', { forbid: { tools: ['start_agent'] } }, false],
  ['tools forbidden and not used', { forbid: { tools: ['web_search'] } }, true],
  [
    'events that settled a call, a task and a notice',
    {
      expect: {
        events: [
          'tool_call_started',
          'tool_result',
          'task_running',
          'task_completed',
          'storage_failed',
          'extension_event',
        ],
      },
    },
    true,
  ],
  [
    'events a hook, a summary and the run end told',
    {
      expect: {
        events: [
          'context_added',
          'model_input_changed',
          'hook_failed',
          'summary_started',
          'summary_done',
          'turn_end',
          'run_failed',
          'done',
        ],
      },
    },
    true,
  ],
  ['events expected and missing', { expect: { events: ['summary_failed'] } }, false],
  ['events forbidden and there', { forbid: { events: ['run_failed'] } }, false],
  ['events forbidden and absent', { forbid: { events: ['summary_failed'] } }, true],
  ['contextHooks expected and there', { expect: { contextHooks: ['notes'] } }, true],
  ['contextHooks expected and missing', { expect: { contextHooks: ['house-rules'] } }, false],
  ['contextHooks forbidden and there', { forbid: { contextHooks: ['notes'] } }, false],
  [
    'transcript, reply, outcome and adapter',
    {
      expect: {
        transcript: ['house-rules'],
        reply: ['Done'],
        outcome: 'completed',
        adapter: 'openai',
      },
    },
    true,
  ],
  ['a wrong outcome', { expect: { outcome: 'failed' } }, false],
];

describe('the checks over the events a run recorded and over the events derived from its channels', () => {
  const run = scriptedRun();
  const recorded = observedOf(run.events);
  const derived = observedOf(evidenceOf(run.entries));

  it.each(CASES)('judge the same: %s', (_name, expectation, passes) => {
    const fromEvents = judgeRun({ expectation, observed: recorded });
    const fromChannels = judgeRun({ expectation, observed: derived });

    expect(fromChannels).toEqual(fromEvents);
    expect(fromChannels.length === 0).toBe(passes);
  });

  it('read the same tool output, tools and hooks, but for the result that was left out', () => {
    const { web_fetch: kept, ...recordedResults } = recorded.toolResults;
    const { web_fetch: lost, ...derivedResults } = derived.toolResults;

    expect(kept).toContain('NEEDLE');
    expect(lost).toBe('');
    expect(derivedResults).toEqual(recordedResults);
    expect(derived.toolErrors).toEqual(recorded.toolErrors);
    expect(derived.tools).toEqual(recorded.tools);
    expect(derived.contextHooks).toEqual(recorded.contextHooks);
  });

  it('keep the sub-agent’s tool calls between the main agent’s, as they arrived', () => {
    const order = (events: Parameters<typeof eventObservations>[0]) =>
      events.flatMap((event) => (event.type === 'tool_result' ? [event.call.id] : []));

    expect(order(evidenceOf(run.entries))).toEqual(order(run.events));
    expect(order(run.events).slice(0, 3)).toEqual(['c1', 'c20', 'c2']);
  });

  it('say which results were left out, and the old events say none', () => {
    expect(derived.omittedResults).toEqual(['web_fetch']);
    expect(recorded.omittedResults).toEqual([]);
  });

  it.each([
    [
      'a substring expected of it',
      { expect: { toolResults: { web_fetch: ['NEEDLE'] } } },
      ['toolResults.web_fetch: cannot judge: result omitted (too large to keep)'],
    ],
    [
      'a pattern forbidden in it',
      { forbid: { toolResults: { web_fetch: ['SECRET'] } } },
      ['toolResults.web_fetch: cannot judge: result omitted (too large to keep)'],
    ],
    [
      'an error forbidden of its tool',
      { forbid: { toolErrors: { web_fetch: ['denied'] } } },
      ['toolErrors.web_fetch: cannot judge: result omitted (too large to keep)'],
    ],
    ['a check on another tool', { expect: { toolResults: { run_command: ['ok'] } } }, []],
  ] satisfies [string, RunExpectation, string[]][])(
    'cannot be judged by what the result held, but the old events could: %s',
    (_name, expectation, verdict) => {
      expect(judgeRun({ expectation, observed: derived })).toEqual(verdict);
      expect(judgeRun({ expectation, observed: recorded })).toEqual([]);
    },
  );

  it('differ only by the event types the items replace, which no check can expect of a new run', () => {
    const lost = recorded.events.filter((type) => !derived.events.includes(type));

    expect(new Set(lost)).toEqual(new Set(['text_delta', 'reasoning', 'tool_batch']));
    expect(derived.events.filter((type) => !recorded.events.includes(type))).toEqual([]);
  });
});
