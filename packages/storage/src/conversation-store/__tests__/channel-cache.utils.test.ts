import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { channelFileIn } from '../../testing/channel-file.fake.js';
import { isChannelIndexCache } from '../channel-cache.utils.js';
import { CHANNEL_INDEX_SUFFIX, CHANNELS_FOLDER } from '../conversation-store.constants.js';

describe('isChannelIndexCache', () => {
  it("names the index file a channel reader keeps beside a log, by the reader's own constants", () => {
    expect(isChannelIndexCache(`${CHANNELS_FOLDER}/a1${CHANNEL_INDEX_SUFFIX}`)).toBe(true);
    expect(isChannelIndexCache(path.join(CHANNELS_FOLDER, `tree${CHANNEL_INDEX_SUFFIX}`))).toBe(
      true,
    );
  });

  it('names it under the folders above a conversation too', () => {
    expect(
      isChannelIndexCache(`conversations/c1/${CHANNELS_FOLDER}/a1${CHANNEL_INDEX_SUFFIX}`),
    ).toBe(true);
  });

  it('names the path the reader writes: the index of a real channel file is one', () => {
    const { indexPath } = channelFileIn({ folder: '/conversation', every: 4, channel: 'a1' });

    expect(isChannelIndexCache(path.relative('/conversation', indexPath))).toBe(true);
  });

  it.each([
    'channels/a1.jsonl',
    'channels/a1.full',
    'channels/a1.idx/other',
    'channels.before-items/a1.idx',
    'a1.idx',
    'index.json',
  ])('does not name %s', (name) => {
    expect(isChannelIndexCache(name)).toBe(false);
  });
});
