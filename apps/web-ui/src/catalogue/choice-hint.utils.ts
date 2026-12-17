import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';

/**
 * What a choice that takes several options asks of the user, in plain words: `choose at least 1,
 * at most 2`, or `choose any number` when the view names no limit. The runtime holds the same
 * limits and refuses a selection that breaks them in its own fixed words.
 */
export function multipleHintOf(
  multiple: NonNullable<ViewComponentOf<'choice'>['multiple']>,
): string {
  const { min, max } = multiple;

  if (min === undefined && max === undefined) return 'choose any number';

  const limits: string[] = [];

  if (min !== undefined) limits.push(`at least ${min}`);

  if (max !== undefined) limits.push(`at most ${max}`);

  return `choose ${limits.join(', ')}`;
}
