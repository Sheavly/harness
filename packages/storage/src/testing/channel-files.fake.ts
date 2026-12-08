import type {
  ChannelEntry,
  ChannelLimits,
  ConversationStore,
} from '@sheavly/core/store/store.types';
import { first } from '@sheavly/testing/store/channel-entries.fake';
import { FileConversationStore } from '../conversation-store/conversation-store.service.js';

/** Test-only: a file store over `folder` that ignores the files it cannot use, held to `limits`. */
export function fileStoreIn(params: {
  folder: string;
  limits?: Partial<ChannelLimits> | undefined;
}): FileConversationStore {
  return new FileConversationStore({
    folder: params.folder,
    onProblem: () => undefined,
    limits: params.limits ?? {},
  });
}

/** Test-only: what `work` rejects with, or `undefined` when it does not reject. */
export async function rejectionOf(work: Promise<unknown>): Promise<unknown> {
  return work.then(
    () => undefined,
    (caughtError: unknown) => caughtError,
  );
}

/** Test-only: a log that gives `entries`, then throws an error whose text is `text`. */
export async function* breaksAfter(params: {
  entries: readonly ChannelEntry[];
  text: string;
}): AsyncGenerator<ChannelEntry> {
  yield* params.entries;
  await Promise.resolve();
  throw new Error(params.text);
}

/** Test-only: every entry channel `channel` of the conversation `first` holds, whole. */
export async function readAll(params: {
  store: ConversationStore;
  channel: string;
}): Promise<ChannelEntry[]> {
  const all: ChannelEntry[] = [];

  for await (const entry of params.store.channel({ id: first, channel: params.channel }).read()) {
    all.push(entry);
  }

  return all;
}
