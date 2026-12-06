import { describe, expect, it } from 'vitest';
import { attachmentNoticeSchema } from '../../attachment/attachment.validator.js';
import { promptSentSchema } from '../../node-command/node-command.validator.js';
import { promptStartedSchema } from '../../queue/queue.validator.js';
import { conversationDetailsSchema } from '../server.validator.js';

const REF = '3f2b8c1e-5a47-4d90-8e16-7b9a2c4d6e01';
const MESSAGE_ID = '0b9f6a1e-7c23-4d58-9a40-5e1d8f3b2c77';
const NODE = 'n1';
const notice = { attachment: REF, name: 'shot.png', reason: 'not_seen_by_model' };
const model = {
  id: '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31',
  name: 'Fast',
  adapter: 'openai',
  model: 'gpt-fast',
};
const details = {
  id: '7a1c3e55-2b64-4f08-8d3a-9c5e1b7d4a20',
  title: 't',
  session: 's',
  running: false,
  startedAt: 1_700_000_000_000,
  workspace: '/w',
  profile: '00000000-0000-4000-8000-000000000001',
  models: [],
  projectTrust: 'trusted',
  permissionMode: 'ask',
};

describe('attachmentNoticeSchema', () => {
  it('names an attachment by reference with a fixed reason, never free text', () => {
    expect(attachmentNoticeSchema.safeParse(notice).success).toBe(true);
    expect(
      attachmentNoticeSchema.safeParse({ attachment: REF, reason: 'not_seen_by_model' }).success,
    ).toBe(true);
    expect(
      attachmentNoticeSchema.safeParse({ ...notice, reason: 'it cannot see /home/me/x' }).success,
    ).toBe(false);
    expect(attachmentNoticeSchema.safeParse({ ...notice, name: '../x.png' }).success).toBe(false);
  });
});

describe('prompt answers and updates with notices', () => {
  const started = {
    status: 'started',
    node: NODE,
    messageId: MESSAGE_ID,
    queued: [],
  };

  it('carries notices on a started prompt and on prompt_started, and is valid without them', () => {
    expect(promptSentSchema.safeParse(started).success).toBe(true);
    expect(promptSentSchema.parse({ ...started, attachmentNotices: [notice] })).toMatchObject({
      attachmentNotices: [notice],
    });

    const update = { type: 'prompt_started', messageId: MESSAGE_ID, text: 'x', queued: [] };

    expect(promptStartedSchema.safeParse(update).success).toBe(true);
    expect(promptStartedSchema.safeParse({ ...update, attachmentNotices: [notice] }).success).toBe(
      true,
    );
  });

  it('refuses an empty notice list: no notice leaves the field out', () => {
    expect(promptSentSchema.safeParse({ ...started, attachmentNotices: [] }).success).toBe(false);
  });

  it('leaves a queued answer without notices: its start says them', () => {
    expect(
      promptSentSchema.parse({ ...started, status: 'queued', attachmentNotices: [notice] }),
    ).not.toHaveProperty('attachmentNotices');
  });
});

describe('conversationDetailsSchema native', () => {
  it('lists the media types the model in use takes, and [] for a model that sees no file', () => {
    expect(
      conversationDetailsSchema.parse({ ...details, model: { ...model, native: [] } }).model.native,
    ).toEqual([]);
    expect(
      conversationDetailsSchema.parse({ ...details, model: { ...model, native: ['image/png'] } })
        .model.native,
    ).toEqual(['image/png']);
  });

  it('reads a server that does not report it, as unknown', () => {
    expect(conversationDetailsSchema.parse({ ...details, model }).model.native).toBeUndefined();
  });

  it('refuses a native entry that is not a media type', () => {
    expect(
      conversationDetailsSchema.safeParse({ ...details, model: { ...model, native: ['PNG'] } })
        .success,
    ).toBe(false);
  });
});
