import type { NativeClipboard } from '@earendil-works/pi-tui';

/**
 * What the clipboard held when it was read: an image (its bytes and the media type those bytes
 * are), files that were copied (their paths), nothing a chat can send, or why it could not be read
 * here at all (no display, no helper for this platform, a read that failed). A reason is for the
 * user to read, in one line.
 */
export type ClipboardRead =
  | { kind: 'image'; bytes: Uint8Array; mediaType: string }
  | { kind: 'files'; paths: string[] }
  | { kind: 'nothing' }
  | { kind: 'unavailable'; reason: string };

/** A way to read the clipboard, or why there is none in this session. */
export type ClipboardSource = { clipboard: NativeClipboard } | { reason: string };
