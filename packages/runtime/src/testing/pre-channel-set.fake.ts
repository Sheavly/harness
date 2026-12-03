import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { PreChannelBuilder } from '../migration/pre-channel/pre-channel-builder.service.js';
import type { PreChannelSet } from '../migration/pre-channel/pre-channel-report.types.js';
import type { PreChannelSources } from '../migration/pre-channel/pre-channel.types.js';

/**
 * Test-only: builds the channels of `sources`, and reads them as the store does (`createChannels`):
 * one after another, in the order given, each to its end.
 */
export async function builtChannels(sources: PreChannelSources): Promise<{
  set: PreChannelSet;
  read: Map<string, ChannelEntry[]>;
}> {
  const set = await PreChannelBuilder.build(sources);
  const read = new Map<string, ChannelEntry[]>();

  for (const { channel, entries } of set.channels) {
    const list: ChannelEntry[] = [];

    for await (const entry of entries) list.push(entry);

    read.set(channel, list);
  }

  return { set, read };
}
