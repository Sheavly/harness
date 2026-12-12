/**
 * The census was asked to write, which it never does: a step's check reached for a write method of
 * the read-only view it was given. It is a bug in the check or in the view, never something to count,
 * so it ends the run instead of landing in a bucket. `what` names the method, never a path.
 */
export class CensusWriteRefusedError extends Error {
  override name = 'CensusWriteRefusedError';

  constructor(what: string) {
    super(`The format census does not write: ${what} was refused`);
  }
}

/**
 * A conversation folder the census will not read as it is: a link or a file that is not a regular
 * one (it could be a pipe or a device, and a read would never end), a folder that should hold a
 * folder, or an entry the user cannot read. `code` is a closed word (an OS code such as `EACCES`, or
 * `SYMLINK`, `NOT_REGULAR`, `NOT_DIRECTORY`), never a name or a path.
 */
export class UnreadableEvidenceError extends Error {
  override name = 'UnreadableEvidenceError';
  readonly code: string;

  constructor(code: string) {
    super(`A conversation folder could not be read as it is (${code})`);
    this.code = code;
  }
}
