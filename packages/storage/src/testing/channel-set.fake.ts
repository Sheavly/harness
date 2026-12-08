import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { writeTextFile } from '../json-file/json-file.helper.js';
import type {
  ChannelSetStep,
  ChannelSetStepHook,
} from '../conversation-store/channel-set.types.js';
import { CHANNEL_STAGING_FOLDER } from '../conversation-store/conversation-store.constants.js';

/** Test-only: a hook that fails `step`, for `channel` when one is named, like a disk would. */
export function failAtSet(step: ChannelSetStep, channel?: string): ChannelSetStepHook {
  return (reached) => {
    if (reached.step === step && (channel ?? reached.channel) === reached.channel) {
      throw new Error('disk failed');
    }
  };
}

/**
 * Test-only: a hook that, when the staged logs are about to be checked, cuts the last line off the
 * staged log of `channel` (`main` unless named) in conversation folder `conversation`, as a write
 * that lost it would. It looks in the staging folder of a channel set unless `staging` names the
 * add's.
 */
export function truncateAtVerify(params: {
  conversation: string;
  channel?: string;
  staging?: string;
}): ChannelSetStepHook {
  const { conversation, channel = 'main', staging = CHANNEL_STAGING_FOLDER } = params;

  return async (reached) => {
    if (reached.step !== 'verify') return;

    const file = path.join(conversation, staging, `${channel}.jsonl`);
    const lines = (await readFile(file, 'utf8')).split('\n').filter((line) => line !== '');

    await writeTextFile({ file, text: `${lines.slice(0, -1).join('\n')}\n` });
  };
}
