import type { ViewOption } from '@sheavly/protocol/view/view.types';
import type { SafeText } from '../render/terminal-text.types.js';
import { terminalBlock, terminalLine } from './safe-lines.utils.js';
import { inlineWords, limitChars } from './view-bounds.utils.js';
import { ViewRow } from './view-row.component.js';
import { OPTION_BOXES, OPTION_ROWS, TONE_MARKS } from './views.constants.js';

/** One option as a row: its box, the tone's mark, the label, and ` — description` when it has one. */
function optionText(params: { option: ViewOption; box: string }): SafeText {
  const { option, box } = params;
  const mark = TONE_MARKS[option.tone ?? 'neutral'];
  const label = terminalLine(limitChars({ text: option.label }));
  const description =
    option.description === undefined ? '' : ` — ${terminalLine(inlineWords(option.description))}`;

  return terminalBlock(`${box} ${mark === '' ? '' : `${mark} `}${label}${description}`);
}

/**
 * The options of a choice, select or multiselect, one row each, inert: `( )` where one is picked,
 * `[ ]` where several may be, the box filled (`(•)`, `[x]`) for the values in `chosen`. The tone
 * of an option is its mark in front of the label. At most `OPTION_ROWS` are drawn, the rest told
 * as a count; every row is cut to the surface.
 */
export function ViewOptions(props: {
  options: readonly ViewOption[];
  mode: keyof typeof OPTION_BOXES;
  chosen?: readonly string[];
  indent?: number;
}) {
  const { options, mode, chosen = [], indent = 0 } = props;
  const drawn = options.slice(0, OPTION_ROWS);
  const left = options.length - drawn.length;

  return (
    <>
      {drawn.map((option, at) => (
        <ViewRow
          key={at}
          indent={indent}
          text={optionText({
            option,
            box: OPTION_BOXES[mode][chosen.includes(option.value) ? 'on' : 'off'],
          })}
        />
      ))}
      {left > 0 && (
        <ViewRow
          indent={indent}
          text={terminalBlock(`… ${left} more ${left === 1 ? 'option' : 'options'}`)}
          dim
        />
      )}
    </>
  );
}
