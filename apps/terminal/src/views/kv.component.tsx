import { Box } from 'ink';
import type { ReactNode } from 'react';
import type { ViewComponent, ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { drawnKvItems, kvColumns, kvLabelLine } from './kv-layout.utils.js';
import { cutLine, terminalBlock } from './safe-lines.utils.js';
import { bodyColumns, limitChars } from './view-bounds.utils.js';
import { NarrowedEnvironment, useViewEnvironment } from './view-environment.component.js';
import { InlineRuns } from './view-runs.component.js';
import { ViewText } from './view-text.component.js';
import { INDENT_CELLS, KV_STACKED_LABEL_END, MORE_ITEMS_MARK } from './views.constants.js';
import type { KvItem } from './views.types.js';

type KvContext = { widthClass: WidthClass; render(component: ViewComponent): ReactNode };

/** The value of an item: inline text drawn here, a component (text, progress, link) as the runtime draws it. */
function valueOf(params: { item: KvItem; context: KvContext }): ReactNode {
  const { value } = params.item;

  if (typeof value === 'string') {
    return <ViewText text={terminalBlock(limitChars({ text: value }))} />;
  }

  if (Array.isArray(value)) return <InlineRuns runs={value} />;

  return params.context.render(value);
}

/**
 * The `kv` component, by the runtime's width class (spec §8.5): `narrow` stacks each label above
 * its value, the label ending in `:` and the value set in two cells; `medium` and `wide` put the
 * labels in one column, as wide as the widest label up to 20 (medium) or 32 (wide) cells and half
 * the row at most, and the value, wrapped, beside it. A label longer than its column is cut with
 * `…`; a value is never cut. At most `MAX_KV_ITEMS` items are drawn.
 */
export function KvView(props: { component: ViewComponentOf<'kv'>; context: KvContext }) {
  const { component, context } = props;
  const { columns } = useViewEnvironment();
  const body = bodyColumns(columns);
  const items = drawnKvItems(component.items);
  const layout = kvColumns({ items, widthClass: context.widthClass, columns: body });

  return (
    <Box flexDirection="column">
      {items.map((item, at) =>
        layout === undefined ? (
          <Box key={at} flexDirection="column">
            <ViewText
              text={cutLine({ text: `${kvLabelLine(item)}${KV_STACKED_LABEL_END}`, columns: body })}
              bold
              wrap="truncate"
            />
            <Box flexDirection="column" paddingLeft={INDENT_CELLS}>
              <NarrowedEnvironment by={INDENT_CELLS}>
                {valueOf({ item, context })}
              </NarrowedEnvironment>
            </Box>
          </Box>
        ) : (
          <Box key={at} flexDirection="row" columnGap={layout.gap}>
            <Box width={layout.label} flexShrink={1}>
              <ViewText
                text={cutLine({ text: kvLabelLine(item), columns: layout.label })}
                dim
                wrap="truncate"
              />
            </Box>
            <Box flexDirection="column" flexGrow={1} flexShrink={1} flexBasis={0}>
              <NarrowedEnvironment by={layout.label + layout.gap}>
                {valueOf({ item, context })}
              </NarrowedEnvironment>
            </Box>
          </Box>
        ),
      )}
      {component.items.length > items.length && (
        <ViewText
          text={terminalBlock(`… ${component.items.length - items.length} ${MORE_ITEMS_MARK}`)}
          dim
        />
      )}
    </Box>
  );
}
