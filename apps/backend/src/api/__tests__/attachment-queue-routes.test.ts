import { describe, expect, it } from 'vitest';
import { PIXEL_PNG_BASE64 } from '@sheavly/host/testing/attachment-conversations.constants';
import { until } from '@sheavly/testing/wait/until.fake';
import { attachmentApi } from '../../testing/attachment-api.fake.js';

describe('the prompt and queue routes carry attachments through the handlers', () => {
  it('keeps what the store knows of a file named in a PUT of the queue, never what the client claims', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const forged = {
      ...stored,
      bytes: 999,
      facts: { width: 9999, height: 9999 },
      name: 'evil.png',
    };
    const put = await made.api.request(`/conversations/${id}/queue`, {
      method: 'PUT',
      body: { queued: ['later'], queuedAttachments: [[forged]] },
    });
    const view = await (await made.api.request(`/conversations/${id}/queue`)).json();

    expect(put.status).toBe(204);
    expect(view).toEqual({ queued: ['later'], queuedAttachments: [[stored]] });
  });

  it('is 404 for a queue that names another conversation’s file, and keeps the queue as it was', async () => {
    const made = attachmentApi();
    const mine = await made.start();
    const theirs = await made.start();
    const stored = await made.uploadPixel(mine);
    const put = await made.api.request(`/conversations/${theirs}/queue`, {
      method: 'PUT',
      body: { queued: ['theirs'], queuedAttachments: [[stored]] },
    });
    const view = await made.api.request(`/conversations/${theirs}/queue`);

    expect(put.status).toBe(404);
    expect(await view.json()).toEqual({ queued: [] });
  });

  it('answers a prompt sent while the conversation is busy as queued, shows only its references, and drains it into a message that holds them', async () => {
    const made = attachmentApi({ held: [1] });
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const send = (body: unknown) =>
      made.api.request(`/conversations/${id}/prompts`, { method: 'POST', body });

    await send({ text: 'first' });
    await until(() => made.prompts.length === 1);

    const queued = await send({ text: 'second', attachments: [{ attachment: stored.attachment }] });
    const view = await made.api.request(`/conversations/${id}/queue`);

    expect(await queued.json()).toMatchObject({ status: 'queued', queued: ['second'] });
    expect(await view.json()).toEqual({ queued: ['second'], queuedAttachments: [[stored]] });

    made.release(1);
    await until(() => made.prompts.length === 2);
    await until(() => made.conversations.get(id).conversation.state === 'idle');

    // The drained line's message holds the reference the queue held (a native part is the next test's).
    const users = made.conversations.messages(id).filter((message) => message.role === 'user');

    expect(users.map((user) => user.content)).toEqual(['first', 'second']);
    expect(users[1]?.role === 'user' ? users[1].attachments : undefined).toEqual([stored]);
  });

  it('takes a prompt with an inline file and a reference together, 200, and stores the inline one', async () => {
    const made = attachmentApi();
    const id = await made.start();
    const stored = await made.uploadPixel(id);
    const response = await made.api.request(`/conversations/${id}/prompts`, {
      method: 'POST',
      body: {
        text: 'both',
        attachments: [
          { mediaType: 'image/png', name: 'inline.png', data: PIXEL_PNG_BASE64 },
          { attachment: stored.attachment },
        ],
      },
    });

    expect(response.status).toBe(200);
    await until(() => made.conversations.get(id).conversation.state === 'idle');

    const [first] = made.conversations.messages(id);

    expect(first?.role === 'user' ? first.attachments?.map(({ name }) => name) : []).toEqual([
      'inline.png',
      'pixel.png',
    ]);
  });
});
