/** The launch code was to be taken from an address, and there is no window to take it from. */
export class LaunchCaptureError extends Error {
  override name = 'LaunchCaptureError';
}

/** The page has no element to draw into: `index.html` and the entry point disagree. */
export class RootElementMissingError extends Error {
  override name = 'RootElementMissingError';
}
