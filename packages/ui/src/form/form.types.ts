import type { FormProps } from '../builders/builders.types.js';

/** What `ui.form.fromZod` cannot read from a zod schema, for one key of it. */
export type FormFieldOptions = {
  /** The label; the key itself when absent. */
  label?: string;
  /** The help line; the schema's `.describe()` text when absent. */
  help?: string;
  placeholder?: string;
  /** A text field holds several lines. */
  multiline?: boolean;
  /** The message a regex field shows when the value does not match: required for a regex. */
  patternMessage?: string;
  /** The label of each option of an enum (or a list of an enum), by value; the value when absent. */
  optionLabels?: Readonly<Record<string, string>>;
};

/** What a zod string schema says that a text field can say too. */
export type StringConstraints = {
  minLength?: number;
  maxLength?: number;
  format?: 'email' | 'url';
  pattern?: RegExp;
};

/** What a zod number schema says that a number field can say too. */
export type NumberConstraints = { min?: number; max?: number; step?: number; integer?: boolean };

/** The length bounds of a zod list schema, which a multiselect's item bounds are. */
export type ItemConstraints = { minItems?: number | undefined; maxItems?: number | undefined };

/** The form's own props (`id`, `submit`, `title`, ...) and what each field needs besides its schema. */
export type FormFromZodOptions = Omit<FormProps, 'fields'> & {
  fields?: Readonly<Record<string, FormFieldOptions>>;
};
