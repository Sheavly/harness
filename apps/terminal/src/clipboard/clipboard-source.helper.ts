import { getNativeClipboard } from '@earendil-works/pi-tui';
import type { NativeClipboard } from '@earendil-works/pi-tui';
import type { ClipboardSource } from './clipboard.types.js';

/**
 * The clipboard this session can read, through the native helper of the terminal library (macOS,
 * Windows, and X11 on Linux), or why there is none, in words that say what to change. On Linux the
 * helper talks to the X server, so it needs the `DISPLAY` the terminal window has: a chat run in
 * tmux inherits the one the tmux session was made with, which may be none or a stale one.
 */
export function clipboardSource(
  params: {
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    load?: () => NativeClipboard | undefined;
  } = {},
): ClipboardSource {
  const { platform = process.platform, env = process.env, load = getNativeClipboard } = params;

  if (platform === 'linux' && !env.DISPLAY) {
    return {
      reason:
        'this chat has no X11 display, so it cannot read the clipboard (inside tmux, DISPLAY is often missing: run `tmux set-environment DISPLAY "$DISPLAY"` from a shell in the terminal window)',
    };
  }

  const clipboard = load();

  return clipboard
    ? { clipboard }
    : { reason: `there is no clipboard support for ${platform} ${process.arch} in this chat` };
}
