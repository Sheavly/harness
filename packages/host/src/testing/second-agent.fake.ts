import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import type { Harness } from '../host/host.types.js';

/**
 * Test-only: gives a conversation a second agent, a sub-agent of its main one, and resolves once its
 * channel is stored. Ids are numbered in each conversation, so this is a node, and a channel, that
 * another conversation with only its main agent does not have.
 */
export async function startSecondAgent(harness: Harness): Promise<void> {
  harness.sessions.startChild({
    parentId: harness.mainSession.id,
    startedByCall: callIdSchema.parse('call_1'),
    title: 'helper',
  });
  await harness.nodeChannels?.flush();
}
