/** One file as the app's importer read it: the name it has on disk and its bytes. */
export type ImportedFile = { name: string; bytes: Uint8Array };

/**
 * How the app lets `attach_file` reach files, which is its decision: this extension is generic and
 * holds no path logic of its own. It reads ONE regular file the model named and returns it, and it
 * must refuse (throw an `Error` whose message is safe to show the model, naming `path` and never
 * the file's content) anything the app does not grant: a path outside the folder it grants, a
 * secret, a link, a device or pipe, a file over `maxBytes`, one that is not there. It stops when
 * `signal` aborts.
 */
export type FileImporter = (params: {
  path: string;
  maxBytes: number;
  signal: AbortSignal;
}) => Promise<ImportedFile>;
