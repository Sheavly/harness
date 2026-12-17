import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { ActionError } from './action-error.component.js';
import { buttonStyleOf } from './look.utils.js';

/**
 * The `button` component: a native button, so Enter and Space press it and it is in the tab order.
 * Pressing it sends its action through the runtime, which decides whether it may go (a `danger`
 * button outside a `confirm` is refused as `confirm_required`, and nothing extra is shown for
 * that). While the action is in flight the button is disabled and `aria-busy`, and what the action
 * said when it failed is an alert beside it. The wrapper carries the hooks a test and a gesture
 * find the control by.
 */
export function Button(props: ReactCatalogueProps<ViewComponentOf<'button'>>) {
  const { component } = props;
  const { state, dispatch } = useAction({ id: component.id });
  const pending = state.status === 'pending';
  const style = buttonStyleOf(component.style);

  return (
    <div className="sw-button-group" data-component={component.id}>
      <button
        type="button"
        className="sw-button"
        data-style={style}
        {...(style === 'danger' && { 'data-tone': 'danger' })}
        data-press=""
        disabled={pending}
        aria-busy={pending ? true : undefined}
        onClick={(event) => {
          event.preventDefault();
          void dispatch();
        }}
      >
        {safeText(component.label)}
      </button>
      <ActionError error={state.error} />
    </div>
  );
}
