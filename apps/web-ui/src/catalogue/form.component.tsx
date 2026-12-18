import { safeText } from '@sheavly/protocol/view/view-text-safe.utils';
import type { ViewComponentOf } from '@sheavly/protocol/view/view.types';
import { useAction } from '@sheavly/ui-react/action/action.helper';
import { useLocal } from '@sheavly/ui-react/local/local.helper';
import type { ReactCatalogueProps } from '@sheavly/ui-react/react-catalogue/react-catalogue.types';
import { ActionError } from './action-error.component.js';
import { FormField } from './form-field.component.js';
import { useFocusFirstInvalid } from './focus-first-invalid.helper.js';
import { InlineRuns } from './inline-runs.component.js';
import { ownRead } from './own-read.utils.js';
import { useSlotToken } from './slot-token.helper.js';

/**
 * The `form` component: a native form whose fields are drawn from the view and whose values are the
 * runtime's (each keystroke is written to its local state, so they survive a patch). Enter in a
 * text field or the submit button sends it, and every handler calls `preventDefault`, so the page
 * never navigates. The browser checks nothing (`noValidate`): the runtime checks locally and says
 * what is wrong in its fixed words, beside each field, and a refused submit moves the focus to the
 * first field it refused. Cancel puts back what the view says. While the action is in flight the
 * buttons are disabled and the form is `aria-busy`.
 */
export function Form(props: ReactCatalogueProps<ViewComponentOf<'form'>>) {
  const { component } = props;
  const titleToken = useSlotToken('title');
  const { state, dispatch } = useAction({ id: component.id });
  const { local, fill, reset } = useLocal({ id: component.id });
  const values = local.kind === 'form' ? local.values : {};
  const pending = state.status === 'pending';
  const { formRef, noteRefusal } = useFocusFirstInvalid({
    fields: component.fields,
    errors: state.fieldErrors,
  });

  return (
    <form
      ref={formRef}
      noValidate
      className="sw-form"
      data-component={component.id}
      {...(component.title !== undefined && { 'aria-labelledby': titleToken })}
      {...(pending && { 'aria-busy': true })}
      onSubmit={(event) => {
        event.preventDefault();
        void dispatch().then(noteRefusal);
      }}
    >
      {component.title !== undefined && (
        <p id={titleToken} className="sw-form-title">
          <InlineRuns inline={component.title} plain />
        </p>
      )}
      {component.description !== undefined && (
        <p className="sw-form-description">
          <InlineRuns inline={component.description} />
        </p>
      )}
      {component.fields.map((field) => (
        <FormField
          key={field.name}
          field={field}
          value={ownRead({ record: values, key: field.name })}
          error={ownRead({ record: state.fieldErrors, key: field.name })}
          onChange={(value) => {
            fill({ field: field.name, value });
          }}
        />
      ))}
      <div className="sw-form-actions">
        <button type="submit" className="sw-button" data-style="primary" disabled={pending}>
          {safeText(component.submit.label)}
        </button>
        {component.cancel !== undefined && (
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
            {safeText(component.cancel.label)}
          </button>
        )}
      </div>
      <ActionError error={state.error} />
    </form>
  );
}
