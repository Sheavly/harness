/** A read-only view has no editor: whoever asked for one wanted a view a user can type in. */
export class ReadOnlyViewError extends Error {
  override name = 'ReadOnlyViewError';

  constructor() {
    super('A read-only view has no editor');
  }
}

/** A view was drawn outside a `ViewEnvironment`, so it has no width to keep to. */
export class ViewEnvironmentMissingError extends Error {
  override name = 'ViewEnvironmentMissingError';

  constructor() {
    super('A view was drawn outside a ViewEnvironment');
  }
}
