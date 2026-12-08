import { Box } from 'ink';
import type { ReactNode } from 'react';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { STACK_GAP_ROWS } from './views.constants.js';

/**
 * The `stack` component: its children in a column, `gap` blank rows apart: none 0, small 0,
 * normal 1. A terminal row is as tall as a line of text, so a normal gap, about one line, is one
 * blank row and a small one, about half a line, rounds to none: rows are the scarce thing on a
 * screen. A stack that names no gap is `normal`. It adds no indentation, so it takes no width from
 * its children.
 */
export function StackView(props: { component: ViewComponentOf<'stack'>; children?: ReactNode }) {
  const { gap = 'normal' } = props.component;

  return (
    <Box flexDirection="column" rowGap={STACK_GAP_ROWS[gap]}>
      {props.children}
    </Box>
  );
}
