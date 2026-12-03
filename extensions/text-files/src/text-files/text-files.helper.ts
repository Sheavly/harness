import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { textFilesType } from './text-files-type.utils.js';

// src/text-files/ and dist/text-files/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * The attachment type for text and data files (plain text, Markdown, CSV, TSV, JSON, NDJSON), for
 * any run. It reads only the bytes it is handed and holds no service, tool or setting.
 */
export function createTextFilesExtension(): Extension {
  return defineExtension({
    manifest,
    activate: () => ({ attachmentTypes: [textFilesType()] }),
  });
}
