import { describe, expect, it } from 'vitest';
import { ConversationFormatError } from '../format.errors.js';
import { StoreError } from '../store.errors.js';

describe('ConversationFormatError', () => {
  it('is a failing store, so every caller that handles one handles it', () => {
    const error = new ConversationFormatError({
      format: 'newer_version',
      message: 'Conversation c is stored in a newer form than this program reads',
    });

    expect(error).toBeInstanceOf(StoreError);
    expect(error).toMatchObject({
      name: 'ConversationFormatError',
      reason: 'failed',
      format: 'newer_version',
      damaged: false,
    });
  });

  it('keeps the error behind it as the cause, apart from its message', () => {
    const behind = new Error('disk');
    const error = new ConversationFormatError({
      format: 'upgrade_failed',
      message: 'Conversation c could not be upgraded',
      cause: behind,
    });

    expect(error.cause).toBe(behind);
    expect(error.message).not.toContain('disk');
  });
});
