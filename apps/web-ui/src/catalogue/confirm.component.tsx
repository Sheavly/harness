import { DEFAULT_CANCEL_LABEL } from '@sheavly/protocol/view/view-text.constants';
import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { SCREEN_READER_CLASS } from './catalogue.constants.js';
import { InlineRuns } from './inline-runs.component.js';
import { useSlotToken } from './slot-token.helper.js';
import { toneOf, toneWord } from './tone.utils.js';

/**
 * The `confirm` component: a group named by its title and described by its message, the child it
 * gates as the runtime drew it, and the two buttons. The child's own control stays where it is and
 * the runtime refuses its press (`confirm_required`), so the one way to send is the confirm
 * button, which asks the runtime to send the child's action. Cancel puts back what the user
 * changed in the child and sends nothing. The tone is a word and a mark, never colour alone, and
 * a danger tone also draws the confirm button as one. The failure of the child is drawn by the
 * child, which holds the state a confirm has, so it is said once. Nothing here moves the focus.
 */
export function Confirm(props: ReactCatalogueProps<ViewComponentOf<'confirm'>>) {
  const { component, children } = props;
  const titleToken = useSlotToken('title');
  const messageToken = useSlotToken('message');
  const { state, confirm } = useAction({ id: component.id });
  const { reset } = useLocal({ id: component.child.id });
  const tone = toneOf(component.tone);
  const word = toneWord(tone);
  const pending = state.status === 'pending';

  return (
    <div
      className="sw-confirm"
      role="group"
      aria-labelledby={titleToken}
      aria-describedby={messageToken}
      data-component={component.id}
      data-tone={tone}
    >
      <p id={titleToken} className="sw-confirm-title">
        {word !== undefined && <span className={SCREEN_READER_CLASS}>{word}: </span>}
        <InlineRuns inline={component.title} plain />
      </p>
      <p id={messageToken} className="sw-confirm-message">
        <InlineRuns inline={component.message} plain />
      </p>
      <div className="sw-confirm-child">{children}</div>
      <div className="sw-form-actions">
        <button
          type="button"
          className="sw-button"
          data-style={tone === 'danger' ? 'danger' : 'primary'}
          data-confirm=""
          disabled={pending}
          {...(pending && { 'aria-busy': true })}
          onClick={(event) => {
            event.preventDefault();
            void confirm();
          }}
        >
          {safeText(component.confirmLabel)}
        </button>
        <button
          type="button"
          className="sw-button"
          data-style="subtle"
          disabled={pending}
          onClick={(event) => {
            event.preventDefault();
            reset();
          }}
        >
          {safeText(component.cancelLabel ?? DEFAULT_CANCEL_LABEL)}
        </button>
      </div>
    </div>
  );
}
