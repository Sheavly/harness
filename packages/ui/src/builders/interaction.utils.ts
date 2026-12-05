import type {
  AuthoredButton,
  AuthoredChoice,
  AuthoredConfirm,
  AuthoredForm,
} from '../authoring/authoring.types.js';
import type { ButtonProps, ChoiceProps, ConfirmProps, FormProps } from './builders.types.js';
import { actionRefOf } from './children.utils.js';

/** A button; `action` may be a name alone (`action: 'rerun-failed'` is `{ name: 'rerun-failed' }`). */
export function button(props: ButtonProps): AuthoredButton {
  return { ...props, type: 'button', action: actionRefOf(props.action) };
}

/** A form; the `action` of `submit` and `cancel` may be a name alone. */
export function form(props: FormProps): AuthoredForm {
  const { submit, cancel, ...rest } = props;
  const cancelOf = cancel && {
    label: cancel.label,
    ...(cancel.action === undefined ? {} : { action: actionRefOf(cancel.action) }),
  };

  return {
    ...rest,
    type: 'form',
    submit: { label: submit.label, action: actionRefOf(submit.action) },
    ...(cancelOf ? { cancel: cancelOf } : {}),
  };
}

/** A choice; `action` may be a name alone. */
export function choice(props: ChoiceProps): AuthoredChoice {
  return { ...props, type: 'choice', action: actionRefOf(props.action) };
}

/** The must-honour gate around one button, form or choice (its `child`). */
export function confirm(props: ConfirmProps): AuthoredConfirm {
  return { ...props, type: 'confirm' };
}
