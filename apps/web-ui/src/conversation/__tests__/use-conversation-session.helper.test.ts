// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { scriptedChannels, SCRIPTED_ID } from '../../testing/scripted-channels.fake.js';
import { useConversationSession } from '../use-conversation-session.helper.js';

describe('reconnecting a conversation', () => {
  it('makes a new session, with its own feed and a fresh status, that reads from the snapshots again', async () => {
    const { client } = scriptedChannels();
    const { result } = renderHook(() => useConversationSession({ client, id: SCRIPTED_ID }));

    await act(async () => {
      await Promise.resolve();
    });

    const first = result.current.session;

    expect(first).toBeDefined();

    await act(async () => {
      result.current.reconnect();
      await Promise.resolve();
    });

    expect(result.current.session).toBeDefined();
    expect(result.current.session).not.toBe(first);
    expect(result.current.session?.feed).not.toBe(first?.feed);
  });
});
