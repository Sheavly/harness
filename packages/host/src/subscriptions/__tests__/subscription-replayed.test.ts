import { describe, expect, it } from 'vitest';
import {
  agent,
  churn,
  open,
  pausedStart,
  plain,
  rest,
  take,
  wholeLife,
} from '../../testing/subscription-world.fake.js';

describe('the end of the replay of a channel', () => {
  it.each(['before', 'after'] as const)(
    'comes before what is told after it, and after none of it, when the read took the channel as it was %s the writes made while it was read',
    async (when) => {
      const { store, world, opening } = await pausedStart(when);

      // Stored and told while the history is read: not in it, so it comes after the marker.
      churn({ world, cycles: 1 });
      await world.writer.flush();
      store.release();

      const frames = (await opening).frames();

      expect(plain(await take(frames, 2))).toEqual(['opened s0', 'replayed s0']);

      // Told after the marker was sent.
      churn({ world, cycles: 1 });
      world.sessions.end({ id: world.main.id, state: 'completed' });

      expect(plain(await rest(frames))).toEqual([
        'updated s1',
        'updated s2',
        'updated s3',
        'updated s4',
        'closed s5',
        'end:completed s5',
      ]);
    },
  );

  it('names the last cursor it replayed for a channel that had stored more than it was asked for', async () => {
    const { world, main } = agent();

    await wholeLife(world);

    const heard = await Promise.all(
      ['start', 'tail:2', 's0'].map(async (from) =>
        plain(await rest((await open({ world, channels: [[main, from]] })).frames())),
      ),
    );

    // Each ends its history with the marker at the channel's last entry, then its end.
    expect(heard.map((frames) => frames.slice(-2))).toEqual([
      ['replayed s3', 'end:completed s3'],
      ['replayed s3', 'end:completed s3'],
      ['replayed s3', 'end:completed s3'],
    ]);
    expect(heard.map((frames) => frames.filter((each) => each.startsWith('replayed')))).toEqual([
      ['replayed s3'],
      ['replayed s3'],
      ['replayed s3'],
    ]);
  });
});
