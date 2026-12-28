import type { ViewComponent, ViewIssue, ViewIssueCode } from '@sheavly/protocol/view/view.types';

/**
 * What `normaliseView` answers: the wire view, or why it refused. A refusal is a value, not a
 * throw, as the fold of the views channel answers one: the input is untrusted.
 */
export type NormaliseResult =
  { ok: true; view: ViewComponent } | { ok: false; issues: ViewIssue[] };

/**
 * What `copyAuthoredInput` answers: the one plain JSON copy of the authored value, or the issues
 * that say why it has none. Everything after the copy reads the copy only.
 */
export type AuthoredCopyResult = { ok: true; copy: unknown } | { ok: false; issues: ViewIssue[] };

/** One authored input of the golden set (`testing/normalise-fixtures.fake.ts`), named for what it shows. */
export type NormaliseFixture = { name: string; authored: unknown };

/** A node as a rule sees it: a plain object (a rule only reads and writes components). */
export type RuleNode = Record<string, unknown>;

/** Where a rule found the authored node wrong: a path inside the node (`''` is the node) and a code. */
export type RuleIssue = { path: string; code: ViewIssueCode };

export type RuleResult = { ok: true; node: RuleNode } | { ok: false; issues: RuleIssue[] };

/** Where the node is in the authored view (`root.children.1`): unique, so a rule can derive ids from it. */
export type RuleContext = { path: string };

/**
 * One normalisation rule: it replaces a node that `applies` with its wire form, in place (the
 * result stands where the node stood, which is what lets an issue found after normalising be
 * reported at the authored node). A rule that finds the node wrong refuses with issues instead.
 * Rules run in order on every node, parents before their children.
 */
export type NormaliseRule = {
  name: string;
  applies: (node: RuleNode) => boolean;
  rewrite: (node: RuleNode, context: RuleContext) => RuleResult;
};
