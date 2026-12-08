import { Box } from 'ink';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { terminalBlock } from './safe-lines.utils.js';
import { inlineWords } from './view-bounds.utils.js';
import { ViewOptions } from './view-options.component.js';
import { ViewRow } from './view-row.component.js';

/** What a `multiple` choice asks: `choose at least 1, at most 2`, or any number. */
function multipleHint(multiple: NonNullable<ViewComponentOf<'choice'>['multiple']>): string {
  const parts = [
    ...(multiple.min === undefined ? [] : [`at least ${multiple.min}`]),
    ...(multiple.max === undefined ? [] : [`at most ${multiple.max}`]),
  ];

  return parts.length === 0 ? 'choose any number' : `choose ${parts.join(', ')}`;
}

/**
 * The `choice` component, drawn and inert: the prompt in bold, then each option as `( )` (one may
 * be picked) or `[ ]` (several may, with the count asked below), the tone of an option as its
 * mark. The schema names no default, so none is marked chosen; the action it would run is not drawn.
 */
export function ChoiceView(props: { component: ViewComponentOf<'choice'> }) {
  const { prompt, options, multiple } = props.component;

  return (
    <Box flexDirection="column">
      {prompt !== undefined && <ViewRow text={terminalBlock(inlineWords(prompt))} bold />}
      <ViewOptions options={options} mode={multiple === undefined ? 'single' : 'multiple'} />
      {multiple !== undefined && <ViewRow text={terminalBlock(multipleHint(multiple))} dim />}
    </Box>
  );
}
