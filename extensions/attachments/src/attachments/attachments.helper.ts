import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { ATTACHMENTS } from '@sheavly/extension/run-services/run-services.utils';
import { createAttachFileTool } from '../attach-file/attach-file.tool.js';
import { createReadAttachmentTool } from '../read-attachment/read-attachment.tool.js';
import type { AttachmentsExtensionOptions } from './attachments.types.js';

// src/attachments/ and dist/attachments/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * The tools that work with the files of a conversation, for any run (a coding one or not):
 * `read_attachment` pages through the text of a file a message named, and `attach_file` brings a
 * file from disk in, when the app grants a way to read one (`importFile`). Both reach the
 * conversation's files only through the `attachments` run service, under the grant
 * `attachment:read`: text, never bytes, and never another conversation's.
 */
export function createAttachmentsExtension(options: AttachmentsExtensionOptions = {}): Extension {
  const { importFile } = options;

  return defineExtension({
    manifest,
    activate: ({ services }) => {
      const attachments = services.get(ATTACHMENTS);

      return {
        tools: [
          createReadAttachmentTool(attachments),
          ...(importFile ? [createAttachFileTool({ importFile, attachments })] : []),
        ],
      };
    },
  });
}
