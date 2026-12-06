import { z } from 'zod';
import { formSchema } from '@sheavly/protocol/view/view-interaction.validator';
import type { AuthoredForm } from '../authoring/authoring.types.js';
import { form } from '../builders/interaction.utils.js';
import { FormFromZodError } from './form.errors.js';
import type { FormFieldOptions, FormFromZodOptions } from './form.types.js';
import { fieldOf, slotOf } from './form-zod-field.utils.js';

function fieldOptionsOf(params: { options: FormFromZodOptions; key: string }): FormFieldOptions {
  const { options, key } = params;
  const { fields } = options;

  return fields && Object.hasOwn(fields, key) ? (fields[key] ?? {}) : {};
}

/** A key named in `options.fields` that the schema does not have is a typo: refused. */
function refuseUnknownOptionKeys(params: { options: FormFromZodOptions; keys: string[] }) {
  const { options, keys } = params;
  const unknown = Object.keys(options.fields ?? {}).find((key) => !keys.includes(key));

  if (unknown !== undefined) {
    throw new FormFromZodError(unknown, 'options.fields names a key the schema does not have');
  }
}

/**
 * The form built must be one the catalogue accepts. A catalogue rule the converter does not know
 * (a cap, a pattern that needs a max length) is reported at the field it concerns.
 */
function refuseInvalidForm(built: AuthoredForm): void {
  const parsed = formSchema.safeParse(built);

  if (parsed.success) return;

  const [issue] = parsed.error.issues;
  const [where, index] = issue?.path ?? [];
  const field = where === 'fields' && typeof index === 'number' ? built.fields[index] : undefined;

  // Zod's own message is not echoed: the reason is fixed and the path says where.
  const at = (issue?.path ?? []).map(String).join('.');

  throw new FormFromZodError(
    field?.name ?? 'schema',
    `the form built is not one the catalogue accepts (at ${at === '' ? 'the form' : at})`,
  );
}

/**
 * The `form` component for a zod object schema (`ui.form.fromZod`). The subset it reads: an
 * object whose keys are strings (length, `email`, `url`, an anchored regex), numbers (inclusive
 * bounds, `int`, `multipleOf`), booleans, enums and lists of an enum, each optionally `.optional()`
 * or `.default(...)`. Anything else throws a `FormFromZodError` naming the key and why: unions,
 * nested objects, other lists, transforms, refinements, `nullable`, exclusive bounds, a regex
 * outside the catalogue's pattern grammar.
 *
 * A key that is neither optional nor defaulted is `required`. The label is the key unless
 * `options.fields[key].label` says otherwise; help is `options.fields[key].help` or the schema's
 * `.describe()` text.
 */
export function formFromZod(params: {
  schema: z.ZodType;
  options: FormFromZodOptions;
}): AuthoredForm {
  const { schema, options } = params;

  if (!(schema instanceof z.ZodObject)) {
    throw new FormFromZodError('schema', 'a form is made from a z.object');
  }

  const catchall = schema.def.catchall;

  if (catchall !== undefined && catchall._zod.def.type !== 'never') {
    throw new FormFromZodError(
      'schema',
      'the object must not allow unknown keys: use strictObject',
    );
  }

  const entries = Object.entries<unknown>(schema._zod.def.shape).flatMap(
    ([key, field]): [string, z.core.$ZodType][] =>
      field instanceof z.core.$ZodType ? [[key, field]] : [],
  );

  refuseUnknownOptionKeys({ options, keys: entries.map(([key]) => key) });

  const { fields: _fieldOptions, ...formProps } = options;
  const fields = entries.map(([key, field]) =>
    fieldOf({ key, slot: slotOf(field), options: fieldOptionsOf({ options, key }) }),
  );
  const built = form({ ...formProps, fields });

  refuseInvalidForm(built);

  return built;
}
