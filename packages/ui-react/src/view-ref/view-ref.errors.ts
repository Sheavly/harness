/**
 * A hook that acts for a view used outside a view's frame: a component acts only on the view it is
 * drawn in, and only `ViewFrame` says which that is. A component drawn by a `ViewFrame` (so by
 * `Surface`) is always inside one. It names the hook only, never a value.
 */
export class MissingViewRefError extends Error {
  override name = 'MissingViewRefError';

  constructor(user: string) {
    super(`${user} must be used inside a ViewFrame: a component acts only on its own view`);
  }
}
