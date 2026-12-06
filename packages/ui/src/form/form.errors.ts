/**
 * A zod schema `ui.form.fromZod` cannot turn into form fields. It names where (a key of the
 * object, or `schema` for the object itself) and why, so a mismatch is the author's failure at
 * build or test time, not a user's. It never holds a value.
 */
export class FormFromZodError extends Error {
  override name = 'FormFromZodError';

  constructor(
    readonly path: string,
    readonly reason: string,
  ) {
    super(`form field "${path}": ${reason}`);
  }
}
