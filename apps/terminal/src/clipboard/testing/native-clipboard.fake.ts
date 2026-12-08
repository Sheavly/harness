import type { NativeClipboard } from '@earendil-works/pi-tui';

/**
 * Test-only: a native clipboard helper holding `image` (`null`: none, `undefined`: the helper
 * cannot read it here) and, when the platform can say, the copied `paths`. `fails` makes every
 * read reject with it, as a transfer that went wrong does.
 */
export function clipboardHolding(params: {
  image?: Uint8Array | null | undefined;
  paths?: string[] | null | undefined;
  fails?: unknown;
  canSayPaths?: boolean;
}): NativeClipboard {
  const { paths = null, fails, canSayPaths = true } = params;
  // `undefined` is an answer of the helper ("cannot be read here"), so only an absent key is `null`.
  const image = 'image' in params ? params.image : null;
  // A helper may reject with anything; the cast says so to the rule that wants errors.
  const rejection = fails as Error;
  const read = <T>(value: T) =>
    fails === undefined ? Promise.resolve(value) : Promise.reject(rejection);

  return {
    getText: () => Promise.resolve(null),
    getImage: () => read(image),
    ...(canSayPaths && { getFilePaths: () => read(paths) }),
  };
}
