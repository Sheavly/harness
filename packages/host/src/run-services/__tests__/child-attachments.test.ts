import { describe, expect, it } from 'vitest';
import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { RunAttachments } from '@sheavly/core/attachment/attachment.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import type { Provider, ProviderRequest } from '@sheavly/core/provider/provider.types';
import { CHILD_SESSIONS } from '@sheavly/extension/run-services/run-services.utils';
import { runSession, streamAgent } from '@sheavly/loop/stream-agent/stream-agent.helper';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { createConversation } from '../../conversation/conversation.helper.js';
import { createHarness } from '../../host/host.helper.js';
import { say } from '../../testing/conversations.fake.js';
import { scopeRun } from '../../testing/scope-run.fake.js';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';

function shared(): RunAttachments {
  return { types: new AttachmentTypes([imageAttachmentType()]), store: new MemoryAttachments() };
}

/** A child run of a real host, asked about `attachments` the parent's store holds. */
async function childRun(attachments: RunAttachments | undefined, store: RunAttachments) {
  const file = await ingestAttachment({
    types: store.types,
    store: store.store,
    input: { mediaType: 'image/png', name: 'shot.png', data: PNG },
  });
  const requests: ProviderRequest[] = [];
  const scripted = scriptedProvider([say('seen')]);
  const provider: Provider = {
    // An undeclared `native` means none, so a provider that wants the bytes declares the type.
    native: ['image/png'],
    stream: (request) => {
      requests.push(request);

      return scripted.stream(request);
    },
  };
  const run = scopeRun({ runSession, ...(attachments && { attachments }) });

  await run.activate([
    { name: 'a', requires: [CHILD_SESSIONS.name], grants: ['sub-agent:create'] },
  ]);

  const scope = run.servicesOf('a').get(CHILD_SESSIONS);
  const child = scope.startChild({
    parentId: run.harness.mainSession.id,
    startedByCall: callIdSchema.parse('c1'),
    title: 'look',
  });
  const messages: HistoryMessage[] = [
    { role: 'user', content: 'what is this', attachments: [file], at: 1 },
  ];

  await scope.runChild({
    child,
    provider,
    tools: [],
    hooks: [],
    instructions: 'be brief',
    messages,
    signal: new AbortController().signal,
  });

  return { requests, file };
}

describe('child runs and attachments', () => {
  it('share the parent’s store and types: a reference the parent made is resolved for the child', async () => {
    const run = shared();
    const { requests } = await childRun(run, run);
    const [sent] = requests[0]?.messages ?? [];

    expect(sent).toMatchObject({ attachments: [{ mediaType: 'image/png', data: PNG }] });
  });

  it('see only a reference when the run keeps no attachments', async () => {
    const { requests, file } = await childRun(undefined, shared());
    const [sent] = requests[0]?.messages ?? [];

    expect(sent).not.toHaveProperty('attachments');
    expect(sent?.content).toContain(`[attachment unavailable] attachment=${file.attachment}`);
  });
});

describe('a conversation and attachments', () => {
  it('gives every prompt’s run the attachment types and store it was created with', async () => {
    const attachments = shared();
    const harness = createHarness({ provider: scriptedProvider([say('hi')]), title: 'chat' });
    const given: unknown[] = [];
    const conversation = createConversation({
      harness,
      tools: [],
      attachments,
      run: (options) => {
        given.push(options.attachments);

        return streamAgent(options);
      },
    });

    await collect(conversation.send('hello'));

    expect(given).toEqual([attachments]);
    expect(given[0]).toBe(attachments);
    await conversation.close();
  });

  it('passes none when it has none', async () => {
    const harness = createHarness({ provider: scriptedProvider([say('hi')]), title: 'chat' });
    const given: ('absent' | 'present')[] = [];
    const conversation = createConversation({
      harness,
      tools: [],
      run: (options) => {
        given.push('attachments' in options ? 'present' : 'absent');

        return streamAgent(options);
      },
    });

    await collect(conversation.send('hello'));

    expect(given).toEqual(['absent']);
    await conversation.close();
  });
});
