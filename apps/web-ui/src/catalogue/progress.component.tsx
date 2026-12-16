import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { PROGRESS_MAX, PROGRESS_TONES } from './catalogue.constants.js';
import { InlineRuns } from './inline-runs.component.js';
import { barValueOf, fractionOf, percentOf, stateOf } from './progress-value.utils.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * The `progress` component: the native bar, and beside it the words that say what it means, which
 * a screen reader reads as a status that is announced when the state changes (spec §7.6). The
 * state is said in a word, not only in the colour, and a bar with no value is indeterminate.
 */
export function Progress(props: ReactCatalogueProps<ViewComponentOf<'progress'>>) {
  const { component } = props;
  const statusToken = useSlotToken('status');
  const fraction = fractionOf(component);
  const state = stateOf(component.state);

  return (
    <div className="sw-progress" data-state={state} data-tone={PROGRESS_TONES[state]}>
      <progress
        className="sw-progress-bar"
        max={PROGRESS_MAX}
        aria-labelledby={statusToken}
        {...(fraction !== undefined && { value: barValueOf(fraction) })}
      />
      <span className="sw-progress-text" id={statusToken} role="status">
        {component.label !== undefined && (
          <>
            <InlineRuns inline={component.label} />{' '}
          </>
        )}
        {fraction !== undefined && <>{percentOf(fraction)}% </>}({state})
      </span>
    </div>
  );
}
