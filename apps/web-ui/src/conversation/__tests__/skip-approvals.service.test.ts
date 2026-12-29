import { describe, expect, it } from 'vitest';
import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { channelViewsFrames } from '../../testing/channel-views.fake.js';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { ConversationSession } from '../conversation-session.service.js';

const ids = ['ask-1', 'ask-2', 'ask-3'].map((id) => approvalIdSchema.parse(id));

function sessionRefusing(refused: readonly string[]) {
  const answered: string[] = [];
  const { client } = scriptedChannels({
    handlers: {
      answerApproval: (call) => {
        const approval = call.params.approval ?? '';

        if (refused.includes(approval)) {
          return { refuse: { status: 400, code: 'bad_request', message: 'already answered' } };
        }

        answered.push(approval);

        return undefined;
      },
    },
  });
  const session = new ConversationSession({
    client,
    id: SCRIPTED_ID,
    channel: () => channelViewsFrames().feed,
  });

  return { session, answered };
}

describe('skipping the approvals the page could not draw', () => {
  it('skips each one and says nothing is wrong when all went through', async () => {
    const { session, answered } = sessionRefusing([]);

    await session.skipApprovals(ids);

    expect(answered.sort()).toEqual(['ask-1', 'ask-2', 'ask-3']);
    expect(session.getStatus().problem).toBeUndefined();
  });

  it('goes on past a refusal, and says that some went through', async () => {
    const { session, answered } = sessionRefusing(['ask-1']);

    await session.skipApprovals(ids);

    expect(answered.sort()).toEqual(['ask-2', 'ask-3']);
    expect(session.getStatus().problem).toBe(
      'Some approvals could not be skipped; the others were.',
    );
  });

  it('says none went through when every one was refused', async () => {
    const { session, answered } = sessionRefusing(['ask-1', 'ask-2', 'ask-3']);

    await session.skipApprovals(ids);

    expect(answered).toEqual([]);
    expect(session.getStatus().problem).toBe('The approvals could not be skipped.');
  });
});
