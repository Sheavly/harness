import type { ConversationStore } from '@sheavly/core/store/store.types';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { LegacyStreamEntry } from '@sheavly/core/store/legacy-stream.types';
import { recordLegacyStream } from '@sheavly/runtime/testing/reopened-conversation.fake';
import type { Harness } from '../host/host.types.js';

/** The recordings of each kept conversation, one for each time it was built, by store and id. */
const recordings = new WeakMap<
  ConversationStore,
  Map<ConversationId, (() => LegacyStreamEntry[])[]>
>();

/** The conversations whose stream a call of `seedRecordedStream` wrote, by store. */
const seeded = new WeakMap<ConversationStore, Set<ConversationId>>();

/**
 * Test-only: starts recording the stream of the earlier form that `harness`, built for
 * conversation `id` of `store`, would have made: nothing writes one now, and the pre-channel
 * migration and the fallback reopen read one. A conversation that is built anew starts with its
 * main session; a reopened one goes on from what an earlier recording holds.
 */
export function recordLegacyStreamOf(params: {
  store: ConversationStore;
  id: ConversationId;
  harness: Harness;
  reopened: boolean;
}): void {
  const { store, id, harness, reopened } = params;
  const byId = recordings.get(store) ?? new Map<ConversationId, (() => LegacyStreamEntry[])[]>();
  const main = harness.sessions.get(harness.mainSession.id);
  const recorded = recordLegacyStream(harness.sessions);
  const opening: LegacyStreamEntry[] =
    reopened || !main
      ? []
      : [
          {
            seq: 0,
            at: main.startedAt,
            sessionId: main.id,
            kind: 'update',
            update: { type: 'session_started', session: main },
          },
        ];

  byId.set(id, [...(byId.get(id) ?? []), () => [...opening, ...recorded]]);
  recordings.set(store, byId);
}

/**
 * Test-only: gives conversation `id` of `store`, which kept no stream of its own, the recording
 * of what its harnesses told, as the stream a release of the earlier form would have left. A store
 * that already holds a stream (an old conversation) keeps it; call it again after the
 * conversation ran more and it is replaced by the longer recording.
 */
export async function seedRecordedStream(params: {
  store: ConversationStore;
  id: ConversationId;
}): Promise<void> {
  const { store, id } = params;

  // Only a memory store can be given a stream; a file store's is written by its own test fake.
  if (!(store instanceof MemoryConversationStore)) return;

  const own = seeded.get(store)?.has(id) ?? false;

  if (!own && (await collect(store.legacyStream(id).read())).length > 0) return;

  store.seedStream({ id, entries: recordedLegacyStream({ store, id }) });
  seeded.set(store, (seeded.get(store) ?? new Set<ConversationId>()).add(id));
}

/** Test-only: an entry of an old stream that starts the main session, with the `seq` it is given. */
export function streamEntryAt(seq: number): LegacyStreamEntry {
  const main = sessionIdSchema.parse('main');

  return {
    seq,
    at: 1,
    sessionId: main,
    kind: 'update',
    update: {
      type: 'session_started',
      session: { id: main, rootId: main, depth: 1, title: 'Chat', state: 'idle', startedAt: 1 },
    },
  };
}

/** Test-only: the old-form stream recorded for conversation `id` of `store`, numbered from 0. */
export function recordedLegacyStream(params: {
  store: ConversationStore;
  id: ConversationId;
}): LegacyStreamEntry[] {
  const parts = recordings.get(params.store)?.get(params.id) ?? [];

  return parts.flatMap((part) => part()).map((entry, seq) => ({ ...entry, seq }));
}
