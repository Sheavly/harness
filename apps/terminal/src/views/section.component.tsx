import { Box } from 'ink';
import type { ReactNode } from 'react';
import { DEFAULT_SECTION_LEVEL } from '@sheavly/protocol/view/view-text.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { terminalLine } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { NestedLevel } from './view-nesting.component.js';
import { ViewText } from './view-text.component.js';
import { COLLAPSIBLE_MARK, INDENT_CELLS, SECTION_LEVEL_MARK } from './views.constants.js';

/**
 * The `section` component: a title row, bold and led by its level as `#` marks (`##` when it names
 * none), which read without colour; its children below it, set in two cells. A collapsible section
 * has `▾` before its title and is drawn open: an inert terminal cannot fold it until input
 * arrives (#686). Its `actions` are buttons, drawn nowhere yet: the button component is a later
 * commit's, and a label drawn here would look pressable.
 */
export function SectionView(props: {
  component: ViewComponentOf<'section'>;
  children?: ReactNode;
}) {
  const { title, level = DEFAULT_SECTION_LEVEL, collapsible } = props.component;
  const heading = `${SECTION_LEVEL_MARK.repeat(level)} ${terminalLine(inlineWords(title))}`;

  return (
    <Box flexDirection="column">
      <ViewText
        text={collapsible === undefined ? heading : `${COLLAPSIBLE_MARK} ${heading}`}
        bold
      />
      <NestedLevel cells={INDENT_CELLS}>{props.children}</NestedLevel>
    </Box>
  );
}
