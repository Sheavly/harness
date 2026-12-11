/**
 * The file in a conversation's folder that says which form its files are in (`{ "version": n }`),
 * beside `index.json` and not a field of it: the index is the wire type of the stored listing and
 * its keeper rewrites it whole. A conversation without it is of version 0, the form conversations
 * had before the file existed.
 */
export const FORMAT_FILE = 'format.json';

/** The most a version file may be: a few bytes are written, so a bigger file is not one of ours. */
export const MAX_FORMAT_FILE_BYTES = 1024;

/** The most a step may write when it replaces one file of a conversation: 16 GiB, past any real log. */
export const MAX_REPLACED_FILE_BYTES = 16 * 1024 ** 3;

/** The most a step reads of a JSON document (`readJsonDocument`): one is read whole, and an index is a few hundred bytes. A bigger file is `unreadable`. */
export const MAX_JSON_DOCUMENT_BYTES = 1024 * 1024;

/** The most parts a step's file name may have (`agents/<session>.history.jsonl` is two). */
export const MAX_FILE_NAME_PARTS = 2;

/** What a replaced file is written to beside itself, until it is renamed over the old one. */
export const REPLACE_SUFFIX = '.replace';
