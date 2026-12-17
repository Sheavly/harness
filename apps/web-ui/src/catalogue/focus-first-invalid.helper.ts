import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { ViewField } from '@sheavly/protocol/view/view.types';
import type { DispatchResult } from '@sheavly/ui-runtime/action/action.types';

/** The element of a field that can take the focus: the control itself, or the first one of a group. */
function focusableOf(element: HTMLElement): HTMLElement | null {
  if (element.matches('input, select, textarea')) return element;

  return element.querySelector<HTMLElement>('input');
}

/** Moves the focus to the control of the field called `name` inside `form`; whether there was one. */
function focusField(params: { form: HTMLFormElement | null; name: string }): boolean {
  const { form, name } = params;
  // Compared as strings, never put in a selector: a field name is the view's own.
  const marked = [...(form?.querySelectorAll<HTMLElement>('[data-field]') ?? [])];
  const target = marked.find((element) => element.dataset.field === name);
  const control = target === undefined ? null : focusableOf(target);

  control?.focus();

  return control !== null;
}

/**
 * Moves the focus to the first field the runtime refused, after the user's own submit was refused
 * as invalid and the fixed messages are drawn: a keyboard user lands on what to fix, and a screen
 * reader reads its message. Nothing else moves the focus: an answer, a patch or an edit never does.
 * `noteRefusal` is given the answer to a submit; `formRef` goes on the form.
 */
export function useFocusFirstInvalid(params: {
  fields: readonly ViewField[];
  errors: Readonly<Record<string, string>>;
}): { formRef: RefObject<HTMLFormElement | null>; noteRefusal: (result: DispatchResult) => void } {
  const { fields, errors } = params;
  const formRef = useRef<HTMLFormElement>(null);
  const [refusals, setRefusals] = useState(0);
  const handled = useRef(0);

  // A refusal is looked at once, in the first render after it, found a field or not: an error
  // that comes later (a patch, the server) is not this refusal's and never takes the focus.
  useEffect(() => {
    if (refusals === handled.current) return;

    handled.current = refusals;

    const first = fields.find(({ name }) => Object.hasOwn(errors, name));

    if (first === undefined) return;

    focusField({ form: formRef.current, name: first.name });
  }, [refusals, fields, errors]);

  const noteRefusal = useCallback((result: DispatchResult) => {
    if (!result.sent && result.reason === 'invalid') setRefusals((count) => count + 1);
  }, []);

  return { formRef, noteRefusal };
}
