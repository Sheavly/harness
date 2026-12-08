import { visibleWidth } from '@earendil-works/pi-tui';
import { Box } from 'ink';
import { Children, type ReactNode } from 'react';
import { MAX_LIST_ITEMS } from '@sheavly/protocol/view/component.constants';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { SafeText } from '../render/terminal-text.types.js';
import { terminalBlock } from './safe-lines.utils.js';
import { NestedLevel } from './view-nesting.component.js';
import { ViewText } from './view-text.component.js';
import { LIST_BULLET, MORE_ITEMS_MARK } from './views.constants.js';

/** The marker of item `at` (from 0): its number, right-aligned to the widest, or a bullet; then a space. */
function markerOf(params: { ordered: boolean; at: number; count: number }): SafeText {
  const { ordered, at, count } = params;

  if (!ordered) return terminalBlock(`${LIST_BULLET} `);

  return terminalBlock(`${String(at + 1).padStart(String(count).length)}. `);
}

/**
 * The `list` component: each item, a component already drawn, beside its marker (`1.` or `•`).
 * The marker column keeps one width, so an item that takes several rows hangs under its first
 * row's text. A list nested past the indentation limit (`MAX_INDENT_LEVELS`) draws its items
 * flat, without markers, so depth cannot take the width. At most `MAX_LIST_ITEMS` are drawn.
 */
export function ListView(props: { component: ViewComponentOf<'list'>; children?: ReactNode }) {
  const all = Children.toArray(props.children);
  const items = all.slice(0, MAX_LIST_ITEMS);
  const ordered = props.component.ordered === true;
  const cells = visibleWidth(markerOf({ ordered, at: 0, count: items.length }));

  return (
    <Box flexDirection="column">
      {items.map((item, at) => (
        <NestedLevel
          key={at}
          cells={cells}
          marker={<ViewText text={markerOf({ ordered, at, count: items.length })} />}
        >
          {item}
        </NestedLevel>
      ))}
      {all.length > items.length && (
        <ViewText text={terminalBlock(`… ${all.length - items.length} ${MORE_ITEMS_MARK}`)} dim />
      )}
    </Box>
  );
}
