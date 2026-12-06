import type { ViewIssue } from '@sheavly/protocol/view/view.types';

/** The longest rewritten path that is `path` or one of its ancestors, if any. */
function rewrittenAbove(params: {
  path: string;
  rewritten: readonly string[];
}): string | undefined {
  const { path, rewritten } = params;
  let best: string | undefined;

  for (const candidate of rewritten) {
    const isAbove = path === candidate || path.startsWith(`${candidate}.`);

    if (isAbove && (best === undefined || candidate.length > best.length)) best = candidate;
  }

  return best;
}

/**
 * Issues found on the normalised tree, at the authored component that produced what they are
 * in. A rule replaces a component where it stands, so a rewritten component has the same path
 * before and after: an issue inside one is reported at the component itself, never at a path
 * inside what the rule made. Every other issue keeps its path. Equal issues are reported once.
 */
export function issuesAtAuthoredPaths(params: {
  issues: readonly ViewIssue[];
  rewritten: readonly string[];
}): ViewIssue[] {
  const { issues, rewritten } = params;
  const seen = new Set<string>();
  const mapped: ViewIssue[] = [];

  for (const issue of issues) {
    const path = rewrittenAbove({ path: issue.path, rewritten }) ?? issue.path;
    const key = `${issue.code}@${path}`;

    if (seen.has(key)) continue;

    seen.add(key);
    mapped.push({ path, code: issue.code });
  }

  return mapped;
}
