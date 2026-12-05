import { blockLines, inlineLabel } from './view-text-inline.utils.js';
import { safeLabel } from './view-text-safe.utils.js';
import type { ViewComponentOf, ViewField, ViewOption } from './view.types.js';

/** A button as text: its label in square brackets, on one line. */
export function buttonText(label: string): string {
  return `[${safeLabel(label)}]`;
}

function optionLabels(options: readonly ViewOption[]): string {
  return `options: ${options.map(({ label }) => safeLabel(label)).join(', ')}`;
}

/** The parts that are set: `[]` for an unset (`undefined`, `false`) one, else its text. */
function present(parts: readonly (string | false | undefined)[]): string[] {
  return parts.filter((part): part is string => typeof part === 'string');
}

function withValue(params: { label: string; value: number | undefined }): string | undefined {
  return params.value === undefined ? undefined : `${params.label} ${params.value}`;
}

function textConstraints(field: Extract<ViewField, { kind: 'text' }>): string[] {
  return present([
    field.multiline ? 'multiline text' : 'text',
    field.required && 'required',
    withValue({ label: 'min length', value: field.minLength }),
    withValue({ label: 'max length', value: field.maxLength }),
    field.format && `format ${field.format}`,
    field.pattern && `pattern: ${safeLabel(field.pattern.message)}`,
  ]);
}

function numberConstraints(field: Extract<ViewField, { kind: 'number' }>): string[] {
  return present([
    'number',
    field.required && 'required',
    field.integer && 'whole',
    withValue({ label: 'min', value: field.min }),
    withValue({ label: 'max', value: field.max }),
    withValue({ label: 'step', value: field.step }),
  ]);
}

/** What a field asks of its value, in a fixed order: kind, then each constraint it has. */
function constraintsOf(field: ViewField): string[] {
  switch (field.kind) {
    case 'text':
      return textConstraints(field);
    case 'number':
      return numberConstraints(field);
    case 'toggle':
      return ['toggle'];
    case 'select':
      return present(['select', field.required && 'required', optionLabels(field.options)]);
    case 'multiselect':
      return present([
        'multiselect',
        optionLabels(field.options),
        withValue({ label: 'min items', value: field.minItems }),
        withValue({ label: 'max items', value: field.maxItems }),
      ]);
  }
}

/**
 * A form as text: its title and description, one `- label (name): constraints` line per field,
 * then its submit and cancel buttons. Defaults and placeholders are not text.
 */
export function formLines(form: ViewComponentOf<'form'>): string[] {
  const fields = form.fields.map(
    (field) =>
      `- ${safeLabel(field.label)} (${safeLabel(field.name)}): ${constraintsOf(field).join(', ')}`,
  );
  const buttons = [form.submit.label, ...(form.cancel ? [form.cancel.label] : [])]
    .map(buttonText)
    .join('  ');

  return [
    ...(form.title === undefined ? [] : [inlineLabel(form.title)]),
    ...(form.description === undefined ? [] : blockLines(form.description)),
    ...fields,
    buttons,
  ];
}

function multipleHint(multiple: NonNullable<ViewComponentOf<'choice'>['multiple']>): string {
  const parts = [
    ...(multiple.min === undefined ? [] : [`at least ${multiple.min}`]),
    ...(multiple.max === undefined ? [] : [`at most ${multiple.max}`]),
  ];

  return parts.length === 0 ? '(choose any number)' : `(choose ${parts.join(', ')})`;
}

/** A choice as text: its prompt, one `- label: description` line per option, a hint if multiple. */
export function choiceLines(choice: ViewComponentOf<'choice'>): string[] {
  const options = choice.options.map((option) => {
    const description = option.description === undefined ? '' : inlineLabel(option.description);
    const label = safeLabel(option.label);

    return description === '' ? `- ${label}` : `- ${label}: ${description}`;
  });

  return [
    ...(choice.prompt === undefined ? [] : blockLines(choice.prompt)),
    ...options,
    ...(choice.multiple ? [multipleHint(choice.multiple)] : []),
  ];
}
