import type { LegacyStreamEntry } from '../../../format-steps/stream-to-channels/stream-form.types.js';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { describe, expect, it } from 'vitest';
import { replayOf, sourcesOf } from '../../../testing/pre-channel-story.fake.js';
import {
  childInfo,
  mainInfo,
  OldStream,
  storyModel,
} from '../../../testing/pre-channel-stream.fake.js';
import { PreChannelBuilder } from '../pre-channel-builder.service.js';
import { StreamPlanner } from '../pre-channel-planner.service.js';
import type { PreChannelSources } from '../pre-channel.types.js';

const ENTRIES = 200_000;
const SESSIONS = 8;
const sessionOf = (index: number) =>
  sessionIdSchema.parse(index === 0 ? 'session-main' : `session-${String(index)}`);

/** The first entries: each of the eight sessions starts (the main agent, and seven sub-agents of it). */
function startingEntries(): LegacyStreamEntry[] {
  const stream = new OldStream().appendUpdate({ type: 'session_started', session: mainInfo() });

  for (let index = 1; index < SESSIONS; index += 1) {
    stream.appendUpdate({
      type: 'session_started',
      session: childInfo({ id: sessionOf(index), startedByCall: `call_${String(index)}` }),
    });
  }

  return stream.entries;
}

/** The rest of the stream, made one entry at a time as it is read: eight sessions' text, in turn. */
function* streamedText(): Generator<LegacyStreamEntry> {
  for (let seq = SESSIONS; seq < ENTRIES; seq += 1) {
    yield {
      seq,
      sessionId: sessionOf(seq % SESSIONS),
      at: 1_000 + seq * 10,
      kind: 'event',
      event: { seq: Math.floor(seq / SESSIONS), type: 'text_delta', text: 'x' },
    };
  }
}

/** A stream of `ENTRIES` entries that is never held: each read makes it again, and counts what it hands out. */
function countedSources() {
  const reads: { opened: number; pulled: number[] } = { opened: 0, pulled: [] };
  const sources: PreChannelSources = {
    ...sourcesOf({ entries: [], history: [] }),
    stream: () => {
      const pass = reads.pulled.length;

      reads.opened += 1;
      reads.pulled.push(0);

      return (async function* () {
        for (const entry of [...startingEntries(), ...streamedText()]) {
          reads.pulled[pass] = (reads.pulled[pass] ?? 0) + 1;
          yield entry;
        }
      })();
    },
    history: () => replayOf([]),
  };

  return { reads, sources };
}

describe('a conversation of 200,000 stream entries over eight sessions', () => {
  it('keeps a plan as small as the number of nodes, whatever the entries it read', () => {
    const planner = new StreamPlanner({
      title: 'Old chat',
      modelId: storyModel(),
      effort: 'medium',
    });

    for (const entry of [...startingEntries(), ...streamedText()]) planner.hearAndPlan(entry);

    const draft = planner.finish();

    expect(draft.nodes).toHaveLength(SESSIONS);
    expect(JSON.stringify(draft).length).toBeLessThan(50_000);
  });

  it('is built lazily: one pass for the plan, then one for each agent’s channel, each read as it is consumed', async () => {
    const { reads, sources } = countedSources();
    const set = await PreChannelBuilder.build(sources);

    expect(reads.opened).toBe(1);
    expect(set.channels).toHaveLength(SESSIONS + 1);

    // The tree has no queue entry to read the stream for.
    const [tree, main, ...others] = set.channels;

    for await (const _entry of tree?.entries ?? []);

    expect(reads.opened).toBe(1);

    // The main agent's channel gives its opening without reading the stream to its end.
    const iterator = (main?.entries ?? replayOf([]))[Symbol.asyncIterator]();

    await iterator.next();
    await iterator.next();

    expect(reads.opened).toBe(2);
    expect(reads.pulled[1]).toBeLessThan(ENTRIES / 2);

    for await (const _entry of { [Symbol.asyncIterator]: () => iterator });

    for (const { entries } of others) {
      for await (const _entry of entries);
    }

    expect(reads.opened).toBe(1 + SESSIONS);

    const report = set.report();

    // No history says what the main agent's one run answered: the only thing it could not tell.
    expect(report).toMatchObject({
      ok: true,
      complete: true,
      problems: [{ kind: 'unmarked_run', count: 1 }],
    });
    // Each agent's text became a few messages: no channel held, or wrote, an entry for each delta.
    expect(report.channels.every(({ written }) => written < 20)).toBe(true);
  }, 120_000);
});
