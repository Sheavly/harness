import { describe, expect, it } from 'vitest';
import {
  firstMessage,
  secondMessage,
  userRecord,
} from '../../../testing/pre-channel-stream.fake.js';
import { sourcesOf, story } from '../../../testing/pre-channel-story.fake.js';
import { planPreChannel } from '../pre-channel-plan.helper.js';

/** The main agent's runs, as the plan decided them, and the problems found. */
async function joined(params: Parameters<typeof story>[0], keep?: (seq: number) => boolean) {
  const { entries, history } = story(params);
  const { plan, problems } = await planPreChannel(
    sourcesOf({ entries, history: keep ? history.filter(({ seq }) => keep(seq)) : history }),
  );
  const [main] = plan.nodes;

  return {
    runs: main?.shape === 'agent' ? main.runs : [],
    problems,
    windowJoined: plan.windowJoined,
  };
}

describe('the text of each prompt', () => {
  it.each([
    [
      'comes from the queue entry that started it, else from the history message with its id, and is no window join',
      {},
      0,
    ],
    [
      'is joined by the time of the message when the stream names no message, taking its id, and is counted as such',
      { ids: false, historyIds: true },
      2,
    ],
  ])('%s', async (_title, params, windowJoined) => {
    const result = await joined(params);

    expect(result.runs).toEqual([
      { cause: 'prompt', messageId: firstMessage(), text: 'first prompt' },
      { cause: 'prompt', messageId: secondMessage(), text: 'second prompt' },
    ]);
    expect(result.problems).toEqual([]);
    expect(result.windowJoined).toBe(windowJoined);
  });

  it('is what the user typed when the message ran skills, not what the model saw', async () => {
    const { entries } = story();
    const history = [
      userRecord({
        seq: 0,
        content: 'the instructions of a skill, and the text',
        id: firstMessage(),
        parts: [
          { type: 'text', text: 'please ' },
          { type: 'skill', name: 'review' },
        ],
      }),
    ];
    const { plan } = await planPreChannel(sourcesOf({ entries, history }));
    const [main] = plan.nodes;

    expect(main?.shape === 'agent' && main.runs[0]).toMatchObject({ text: 'please /review' });
  });

  it('is left out, and counted, when no history message is the prompt of a run that names one', async () => {
    const { runs, problems } = await joined({}, (seq) => seq !== 0);

    expect(runs).toEqual([
      undefined,
      { cause: 'prompt', messageId: secondMessage(), text: 'second prompt' },
    ]);
    expect(problems).toEqual([{ kind: 'unjoined_prompt', count: 1 }]);
  });

  it('is left out when two history messages could be the prompt of a run that names none', async () => {
    const { entries, history } = story({ ids: false, historyIds: true });
    const extra = userRecord({ seq: 4, content: 'steering', id: secondMessage(), at: 1_007 });
    const { plan, problems } = await planPreChannel(
      sourcesOf({ entries, history: [...history, extra] }),
    );
    const [main] = plan.nodes;

    expect(main?.shape === 'agent' && main.runs[0]).toBeUndefined();
    expect(problems).toContainEqual({ kind: 'unjoined_prompt', count: 1 });
  });

  it('is left out when the only message that could be a prompt has no id to start the run with', async () => {
    const { runs, problems } = await joined({ ids: false, historyIds: false });

    expect(runs).toEqual([undefined, undefined]);
    expect(problems).toEqual([{ kind: 'unjoined_prompt', count: 2 }]);
  });

  it('counts a run no history message is joined to as unmarked, never as a prompt', async () => {
    const { runs, problems } = await joined({ ids: false, historyIds: false }, () => false);

    expect(runs).toEqual([undefined, undefined]);
    expect(problems).toEqual([{ kind: 'unmarked_run', count: 2 }]);
  });

  it('reads the history once, for the prompts the stream does not hold', async () => {
    const { entries } = story();
    let reads = 0;
    const sources = sourcesOf({ entries, history: [] });

    await planPreChannel({
      ...sources,
      history: () => {
        reads += 1;

        return sources.history();
      },
    });

    // The first run has no queue entry; the second one has, so one read serves both.
    expect(reads).toBe(1);
  });
});
