import { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { AttachmentStore, AttachmentType } from '@sheavly/core/attachment/attachment.types';
import { imageAttachmentType } from '@sheavly/core/attachment/image-attachment.utils';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { runTool } from '@sheavly/core/tool/tool.helper';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { createHarness } from '@sheavly/host/host/host.helper';
import { runServices } from '@sheavly/host/run-services/run-services.helper';
import { noSubAgentRuns } from '@sheavly/host/testing/run-loop.fake';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { routedProvider, say } from '@sheavly/testing/provider/routed-provider.fake';
import { createAttachmentsExtension } from '../attachments/attachments.helper.js';
import type { AttachmentsExtensionOptions } from '../attachments/attachments.types.js';

/** A text type whose text form is the bytes read as UTF-8, taking `text/plain`. */
const plainTextType: AttachmentType = {
  name: 'fake.text',
  mediaTypes: ['text/plain'],
  inspect: () => ({}),
  toText: (file) => Promise.resolve(Buffer.from(file.bytes).toString('utf8')),
};

/**
 * Test-only: the attachments extension activated on real run services over one conversation's
 * in-memory store (`store`), with the core's image type and `types`. `grants` replaces what the
 * manifest declares, to prove the grant is enforced; `withoutAccess` is an app that keeps no
 * attachments. `call` runs a tool by name as the loop does, so its input is validated.
 */
export async function attachmentsRun(
  options: AttachmentsExtensionOptions & {
    types?: AttachmentType[];
    store?: AttachmentStore;
    grants?: string[];
    withoutAccess?: boolean;
  } = {},
) {
  const store = options.store ?? new MemoryAttachments();
  const types = new AttachmentTypes([
    imageAttachmentType(),
    plainTextType,
    ...(options.types ?? []),
  ]);
  const harness = createHarness({ provider: routedProvider({ go: [say('ok')] }), title: 'go' });
  const made = createAttachmentsExtension({ importFile: options.importFile });
  const extension = options.grants
    ? { ...made, manifest: { ...made.manifest, grants: options.grants } }
    : made;
  const host = new ExtensionHost({
    extensions: [extension],
    services: runServices({
      harness,
      runSession: noSubAgentRuns,
      ...(!options.withoutAccess && { attachmentAccess: { store, types: () => types } }),
    }),
  });
  const { contributions, failed, skipped } = await host.activate({
    signal: new AbortController().signal,
  });

  return {
    store,
    failed,
    skipped,
    tools: contributions.tools.map((tool) => tool.name),
    deactivate: () => host.deactivate(),
    call: (params: { name: string; input: Record<string, unknown>; signal?: AbortSignal }) =>
      runTool({
        tools: [...contributions.tools],
        call: {
          id: callIdSchema.parse('1'),
          name: params.name,
          input: { description: `calling ${params.name}`, ...params.input },
        },
        signal: params.signal ?? new AbortController().signal,
      }),
  };
}
