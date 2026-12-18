import { safeLabel, safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import { SCREEN_READER_CLASS } from './catalogue.constants.js';
import type { OptionControlProps } from './catalogue.types.js';
import { InlineRuns } from './inline-runs.component.js';
import { useSlotToken } from './slot-token.helper.js';
import { toneOf, toneWord } from './tone.utils.js';

/**
 * One option of a group of radios or checkboxes: the control, its label, and the description the
 * control points at. A radio group is one `name`, so the arrow keys move between its options and
 * the browser keeps one of them picked. An option's tone is also said in a word, since colour is
 * never the only signal.
 */
export function OptionControl(props: OptionControlProps) {
  const { kind, option, nameToken, checked, onChange } = props;
  const inputToken = useSlotToken('option');
  const descriptionToken = useSlotToken('description');
  const tone = option.tone === undefined ? undefined : toneOf(option.tone);
  const word = tone === undefined ? undefined : toneWord(tone);

  return (
    <div className="sw-option" {...(tone !== undefined && { 'data-tone': tone })}>
      <input
        type={kind}
        id={inputToken}
        name={nameToken}
        className="sw-option-input"
        data-option={safeLabel(option.value)}
        checked={checked}
        onChange={onChange}
        {...(option.description !== undefined && { 'aria-describedby': descriptionToken })}
      />
      <label htmlFor={inputToken}>
        {word !== undefined && <span className={SCREEN_READER_CLASS}>{word}: </span>}
        {safeText(option.label)}
      </label>
      {option.description !== undefined && (
        <span id={descriptionToken} className="sw-option-description">
          <InlineRuns inline={option.description} />
        </span>
      )}
    </div>
  );
}
