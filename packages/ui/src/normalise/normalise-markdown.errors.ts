import type { ViewIssueCode } from '@sheavly/protocol/view/view.types';

/**
 * The converter's way out of a deep recursion: a markdown that does not fit the wire's bounds
 * (too deep, too wide). It never leaves the rule: the rule turns it into the issue at the
 * markdown component's own path. It holds a code and nothing of the source.
 */
export class MarkdownRefusal extends Error {
  readonly code: ViewIssueCode;

  constructor(code: ViewIssueCode) {
    super(`markdown refused: ${code}`);
    this.name = 'MarkdownRefusal';
    this.code = code;
  }
}
