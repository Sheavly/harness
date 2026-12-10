import type { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';

/** The sessions whose history `store` is asked for from now on, in order (the list grows as it is read). */
export function recordReads(store: MemoryConversationStore): string[] {
  const reads: string[] = [];
  const watch = store.history.bind(store);

  store.history = (params) => {
    if (params.session) reads.push(params.session);

    return watch(params);
  };

  return reads;
}
