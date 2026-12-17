import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { ActionError } from './action-error.component.js';
import { SEND_LABEL } from './catalogue.constants.js';
import { multipleHintOf } from './choice-hint.utils.js';
import { InlineRuns } from './inline-runs.component.js';
import { OptionControl } from './option-control.component.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * The `choice` component: a group of radios when one option is picked, of checkboxes when several
 * may be (`multiple`), each with its label and description, and one `Send` button. A pick is
 * written to the runtime's local state, so it survives a patch, and the button sends it; the
 * runtime checks the number of picks and says what is wrong in its own words. A radio group is
 * one `name`, so the arrow keys move the pick, and Space picks a checkbox. The group is a
 * fieldset named by the prompt.
 */
export function Choice(props: ReactCatalogueProps<ViewComponentOf<'choice'>>) {
  const { component } = props;
  const nameToken = useSlotToken('group');
  const hintToken = useSlotToken('hint');
  const { state, dispatch } = useAction({ id: component.id });
  const { local, select } = useLocal({ id: component.id });
  const picked = local.kind === 'choice' ? (local.selected ?? []) : [];
  const { multiple } = component;
  const pending = state.status === 'pending';

  return (
    <div className="sw-choice" data-component={component.id}>
      <fieldset
        className="sw-choice-group"
        {...(multiple !== undefined && { 'aria-describedby': hintToken })}
      >
        {component.prompt !== undefined && (
          <legend>
            <InlineRuns inline={component.prompt} plain />
          </legend>
        )}
        {component.options.map((option) => (
          <OptionControl
            key={option.value}
            kind={multiple === undefined ? 'radio' : 'checkbox'}
            option={option}
            nameToken={nameToken}
            checked={picked.includes(option.value)}
            onChange={() => {
              if (multiple === undefined) {
                select([option.value]);

                return;
              }

              select(
                picked.includes(option.value)
                  ? picked.filter((one) => one !== option.value)
                  : [...picked, option.value],
              );
            }}
          />
        ))}
        {multiple !== undefined && (
          <p id={hintToken} className="sw-choice-hint">
            {multipleHintOf(multiple)}
          </p>
        )}
      </fieldset>
      <button
        type="button"
        className="sw-button"
        data-style="primary"
        disabled={pending}
        {...(pending && { 'aria-busy': true })}
        onClick={(event) => {
          event.preventDefault();
          void dispatch();
        }}
      >
        {SEND_LABEL}
      </button>
      <ActionError error={state.error} />
    </div>
  );
}
