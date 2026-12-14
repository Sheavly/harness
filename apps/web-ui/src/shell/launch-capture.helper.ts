import { LaunchCaptureError } from '../errors/shell.errors.js';
import { readLaunchCode } from './launch-code.utils.js';
import { LAUNCH_CAPTURE_MARKER } from './shell.constants.js';

// A page always has a window; this says so out loud when it does not, and its text is the marker
// the bundle test looks for to prove the capture runs before React and zod.
if (typeof window === 'undefined') throw new LaunchCaptureError(LAUNCH_CAPTURE_MARKER);

// The one place the launch code is held, and only between this module's evaluation and the
// exchange: it is not logged, not stored and not passed on, and `takeLaunchCode` clears it.
let held: string | undefined = readLaunchCode({ hash: window.location.hash });

// Whatever the fragment held is removed now, as this module is evaluated, which is the first thing
// the page does: no later module can throw its way past it, and the code is in no history entry.
if (window.location.hash !== '') {
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}

/**
 * The launch code the address held when the page loaded, or undefined (a reload, a bookmark, a
 * code the exchange has already taken). It answers the code once: the holder is empty after.
 */
export function takeLaunchCode(): string | undefined {
  const code = held;

  held = undefined;

  return code;
}
