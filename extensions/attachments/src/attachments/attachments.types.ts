import type { FileImporter } from '../attach-file/attach-file.types.js';

/**
 * What an app chooses for the attachments extension. `read_attachment` is always contributed;
 * `attach_file` only when the app gives an `importFile`, since which folder a run may import from
 * (none, a workspace, a project's media folder) is the app's decision and the extension holds no
 * path logic. An app with nothing to grant leaves it out and the tool is not offered.
 */
export type AttachmentsExtensionOptions = { importFile?: FileImporter | undefined };
