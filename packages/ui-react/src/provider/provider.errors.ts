/**
 * A hook or component of this package used outside a `UiRuntimeProvider`: the author's mistake,
 * found the first time it renders. It names the hook or component only, never a value.
 */
export class MissingUiRuntimeProviderError extends Error {
  override name = 'MissingUiRuntimeProviderError';

  constructor(user: string) {
    super(`${user} must be used inside a UiRuntimeProvider`);
  }
}

/**
 * A `UiRuntimeProvider` without a `frame`, which only JavaScript can pass: every view must be
 * drawn inside the attribution frame (spec §8.3), so the provider refuses to render without one.
 */
export class MissingViewFrameError extends Error {
  override name = 'MissingViewFrameError';

  constructor() {
    super('UiRuntimeProvider needs a frame: every view is drawn inside one (spec §8.3)');
  }
}
