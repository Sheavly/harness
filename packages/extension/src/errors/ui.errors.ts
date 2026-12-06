import {
  MAX_LISTED_ISSUES,
  MAX_QUOTED_PATH_CHARS,
  MAX_UI_ISSUES,
  SAFE_PATH_CHARACTERS,
} from '../ui/ui.constants.js';
import type { UiFailure, UiIssue } from '../ui/ui.types.js';

/** A path as a message may quote it: only the characters an id, a field name or an index holds, and cut. */
function quotedPath(path: string): string {
  return path.replace(SAFE_PATH_CHARACTERS, '_').slice(0, MAX_QUOTED_PATH_CHARS);
}

/**
 * An extension's `context.ui` call was refused: before `activate` passed the host's check, after
 * the host stopped the extension, with nothing to write on, or because the view or the change is
 * wrong, uses what the manifest does not declare or spends a budget. Nothing was written and the
 * view keeps its last good state. `issues` say where and why as paths and codes, at most
 * `MAX_UI_ISSUES`; the message holds the extension's name (the host's) and those, never a value
 * the author wrote, a string of the author's, or the message of an error the check hit.
 */
export class ExtensionUiError extends Error {
  override name = 'ExtensionUiError';
  readonly extension: string;
  readonly failure: UiFailure;
  readonly issues: readonly UiIssue[];

  constructor(params: { extension: string; failure: UiFailure; issues?: readonly UiIssue[] }) {
    const { extension, failure } = params;
    const issues = (params.issues ?? [])
      .slice(0, MAX_UI_ISSUES)
      .map(({ path, code }): UiIssue => ({ path: quotedPath(path), code }));
    const listed = issues
      .slice(0, MAX_LISTED_ISSUES)
      .map(({ path, code }) => `${path === '' ? '(view)' : path} (${code})`)
      .join(', ');
    const more =
      issues.length > MAX_LISTED_ISSUES ? ` and ${issues.length - MAX_LISTED_ISSUES} more` : '';

    super(
      `Extension ${extension} cannot show that view: ${failure}${listed === '' ? '' : ` at ${listed}${more}`}`,
    );
    this.extension = extension;
    this.failure = failure;
    this.issues = Object.freeze(issues);
  }
}
