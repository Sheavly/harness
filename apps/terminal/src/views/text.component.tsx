import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { terminalBlock } from './safe-lines.utils.js';
import { limitChars } from './view-bounds.utils.js';
import { InlineRuns } from './view-runs.component.js';
import { ViewText } from './view-text.component.js';

/**
 * The `text` component: a string or runs, in its tone (the mark in front, so the tone reads
 * without colour). `small` is dimmed, `large` bold; `wrap: truncate` keeps each line to one row.
 * Runs keep their own tone, strong, em and code, and a run with a destination is a link.
 */
export function TextView(props: { component: ViewComponentOf<'text'> }) {
  const { content, size, tone, wrap } = props.component;
  const style = {
    ...(tone !== undefined && { tone }),
    ...(size === 'large' && { bold: true }),
    ...(size === 'small' && { dim: true }),
    ...(wrap !== undefined && { wrap }),
  };

  if (typeof content === 'string') {
    return <ViewText text={terminalBlock(limitChars({ text: content }))} {...style} />;
  }

  return <InlineRuns runs={content} {...style} />;
}
