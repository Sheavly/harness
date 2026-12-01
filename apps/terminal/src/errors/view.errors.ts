/** A read-only view has no editor: whoever asked for one wanted a view a user can type in. */
export class ReadOnlyViewError extends Error {
  override name = 'ReadOnlyViewError';

  constructor() {
    super('A read-only view has no editor');
  }
}
