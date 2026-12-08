import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { getCapabilities, hyperlink, setCapabilityOverrides } from '@earendil-works/pi-tui';
import type { Environment } from '@sheavly/core/environment/environment.types';
import type { LinkFile } from '../changes/changes.types.js';
import type { SafeText } from '../render/terminal-text.types.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';

/**
 * Applies `SHEAVLY_HYPERLINKS` (`1` on, `0` off) over what the library detects of the terminal,
 * which the replies' links follow. Anything else leaves the detection as it is. Call it before
 * anything is drawn: the detection is read once.
 */
export function configureHyperlinks(env: Environment): void {
  const setting = env.SHEAVLY_HYPERLINKS;

  if (setting === '1' || setting === '0') setCapabilityOverrides({ hyperlinks: setting === '1' });
}

/**
 * `label` as a link to `url` when the terminal opens links, else the label as it is. The caller
 * has escaped the label and checked the url (a view's link goes through `openableUrl`): neither
 * is touched here, and a url with a control character would end the link early.
 */
export function linkedLabel(params: { label: SafeText; url: string }): string {
  return getCapabilities().hyperlinks ? hyperlink(params.label, params.url) : params.label;
}

/**
 * Shows a path under `root` as a link to its file, when the terminal opens links. Over SSH a
 * `file://` link would name a path on the machine the terminal is on, not the one the files are
 * on, so the path stays text there.
 */
export function createFileLinker(params: { root: string; env: Environment }): LinkFile {
  const { root, env } = params;

  if (!getCapabilities().hyperlinks || env.SSH_CONNECTION || env.SSH_TTY) return plainTerminalText;

  return (path) => hyperlink(plainTerminalText(path), pathToFileURL(resolve(root, path)).href);
}
