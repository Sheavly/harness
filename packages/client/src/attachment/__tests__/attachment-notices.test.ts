import { describe, expect, it } from 'vitest';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { profileIdSchema } from '@sheavly/protocol/profile/profile.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { clientOn, fakeServer } from '../../testing/fake-server.fake.js';

const ID = conversationIdSchema.parse('00000000-0000-4000-8000-0000000000ab');
const REF = attachmentRefSchema.parse('00000000-0000-4000-8000-0000000000ac');
const choice = {
  id: modelIdSchema.parse('00000000-0000-4000-8000-0000000000ad'),
  name: 'DeepSeek V4 Flash',
  adapter: 'openai' as const,
  model: 'deepseek-v4-flash',
};
const details = (model: typeof choice & { native?: string[] }) => ({
  id: ID,
  title: 'chat',
  session: sessionIdSchema.parse('s1'),
  running: false,
  startedAt: 1_700_000_000_000,
  workspace: '/work',
  profile: profileIdSchema.parse('00000000-0000-4000-8000-0000000000ae'),
  model,
  models: [],
  projectTrust: 'trusted' as const,
  permissionMode: 'ask' as const,
});

describe('what the model in use sees, through the client', () => {
  it('reads the media types of the model in use, [] for a model that sees no file', async () => {
    const server = fakeServer({ getConversation: () => details({ ...choice, native: [] }) });

    expect((await clientOn(server).call('getConversation', { id: ID })).model.native).toEqual([]);
  });

  it('reads a server that does not report them as unknown, not as none', async () => {
    const server = fakeServer({ getConversation: () => details(choice) });

    expect(
      (await clientOn(server).call('getConversation', { id: ID })).model.native,
    ).toBeUndefined();
  });
});

describe('the notices of a prompt, through the client', () => {
  it('returns the attachments a started prompt’s model will not see, with a fixed reason', async () => {
    const notice = { attachment: REF, name: 'shot.png', reason: 'not_seen_by_model' as const };
    const server = fakeServer({
      sendPrompt: () => ({
        status: 'started',
        node: nodeIdSchema.parse('agent-1'),
        messageId: messageIdSchema.parse('00000000-0000-4000-8000-0000000000cd'),
        queued: [],
        attachmentNotices: [notice],
      }),
    });
    const sent = await clientOn(server).call('sendPrompt', { id: ID, body: { text: 'look' } });

    expect(sent.status === 'started' ? sent.attachmentNotices : undefined).toEqual([notice]);
  });
});
