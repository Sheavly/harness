import { Box } from 'ink';
import type { ReactNode } from 'react';
import { MAX_SECTION_ACTIONS } from '@sheavly/protocol/view/component.constants';
import { DEFAULT_SECTION_LEVEL } from '@sheavly/protocol/view/view-text.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { terminalBlock, terminalLine } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { ViewButtons } from './view-buttons.component.js';
import { NestedLevel } from './view-nesting.component.js';
import { ViewText } from './view-text.component.js';
import { COLLAPSIBLE_MARK, INDENT_CELLS, SECTION_LEVEL_MARK } from './views.constants.js';

/**
 * The `section` component: a title row, bold and led by its level as `#` marks (`##` when it names
 * none), which read without colour; its children below it, set in two cells. A collapsible section
 * has `▾` before its title and is drawn open: an inert terminal cannot fold it. Its `actions` (at most 4) are drawn as inert buttons under the title, set in
 * with the children, wrapping onto further rows where they do not fit.
 */
export function SectionView(props: {
  component: ViewComponentOf<'section'>;
  children?: ReactNode;
}) {
  const { title, level = DEFAULT_SECTION_LEVEL, collapsible, actions } = props.component;
  const heading = `${SECTION_LEVEL_MARK.repeat(level)} ${terminalLine(inlineWords(title))}`;

  return (
    <Box flexDirection="column">
      <ViewText
        text={terminalBlock(collapsible === undefined ? heading : `${COLLAPSIBLE_MARK} ${heading}`)}
        bold
      />
      <NestedLevel cells={INDENT_CELLS}>
        {actions !== undefined && actions.length > 0 && (
          <ViewButtons buttons={actions.slice(0, MAX_SECTION_ACTIONS)} />
        )}
        {props.children}
      </NestedLevel>
    </Box>
  );
}
