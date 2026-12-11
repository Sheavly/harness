/**
 * `useLive` used outside a view's frame: a bound log is followed on behalf of the view that holds
 * it, and which extension owns that view says what it may follow. A component drawn by a `ViewFrame`
 * (so by `Surface`) is always inside one. It names the hook only, never a value.
 */
export class MissingViewOwnerError extends Error {
  override name = 'MissingViewOwnerError';

  constructor(user: string) {
    super(`${user} must be used inside a ViewFrame: a followed source belongs to the view's owner`);
  }
}
