import { describe, expect, it } from 'vitest';
import type { LiveConversation } from '../conversations.types.js';
import { closeLiveConversation } from '../lifecycle.helper.js';

/** A live conversation whose close and release do what the test says; the rest is not touched. */
function liveWith(params: { close: () => Promise<void>; dispose: () => Promise<void> }) {
  return {
    conversation: { close: params.close },
    dispose: params.dispose,
    harness: {},
  } as unknown as LiveConversation;
}

describe('closing a live conversation', () => {
  it('releases what the app opened even when the close throws, and throws the close’s error', async () => {
    const disposed: string[] = [];
    const live = liveWith({
      close: () => Promise.reject(new Error('close failed')),
      dispose: async () => {
        disposed.push('disposed');
      },
    });

    await expect(closeLiveConversation({ live, keeper: undefined })).rejects.toThrow(
      'close failed',
    );
    expect(disposed).toEqual(['disposed']);
  });

  it('keeps the first error when the release throws too', async () => {
    const live = liveWith({
      close: () => Promise.reject(new Error('close failed')),
      dispose: () => Promise.reject(new Error('dispose failed')),
    });

    await expect(closeLiveConversation({ live, keeper: undefined })).rejects.toThrow(
      'close failed',
    );
  });

  it('throws the release’s error when only it fails', async () => {
    const live = liveWith({
      close: async () => undefined,
      dispose: () => Promise.reject(new Error('dispose failed')),
    });

    await expect(closeLiveConversation({ live, keeper: undefined })).rejects.toThrow(
      'dispose failed',
    );
  });
});
