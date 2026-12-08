import path from 'node:path';
import type { ChannelLimits } from '@sheavly/core/store/store.types';
import { CONVERSATIONS_FOLDER } from '../conversation-store/conversation-store.constants.js';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';
import type { FileProblem } from '../listing/listing.types.js';
import { assertSafeRoot } from '../safe-path/safe-path.helper.js';
import { FormatRunner } from './format-runner.service.js';
import type { FormatEvent } from './format-upgrade.types.js';
import { UpgradingConversationStore } from './upgrading-store.service.js';

/**
 * A workspace's conversations as application code gets them: the file store over `folder` (the
 * workspace's folder, as `FileConversationStore` takes it), decorated so every conversation is made
 * current before it is read or written. It is the only way to obtain a conversation store: the raw
 * `FileConversationStore` is private to the format chain, and lint refuses its import elsewhere.
 *
 * `onProblem` and `limits` are the raw store's. `onFormat` is told of each upgrade that ran and
 * each conversation refused for its form, as counts and a closed reason, and of how far a step
 * that is running is (`progress`); it must not throw.
 */
export function openConversationStore(params: {
  folder: string;
  onProblem: (problem: FileProblem) => void;
  limits?: Partial<ChannelLimits>;
  onFormat?: (event: FormatEvent) => void;
}): UpgradingConversationStore {
  const { folder, onProblem, limits, onFormat } = params;
  const store = new FileConversationStore({ folder, onProblem, ...(limits && { limits }) });
  const runner = new FormatRunner({
    store,
    conversations: path.join(assertSafeRoot(folder), CONVERSATIONS_FOLDER),
    ...(onFormat && { onProgress: (progress) => onFormat({ kind: 'progress', ...progress }) }),
  });

  return new UpgradingConversationStore({ store, runner, ...(onFormat && { onFormat }) });
}
