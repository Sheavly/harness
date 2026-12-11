import { extensionManifestSchema } from '../manifest/manifest.validator.js';

/** A setting declaration of the manifest `notes`, a number by default, with `fields` laid over it. */
export const settingDeclaration = (fields: Record<string, unknown>) => ({
  name: 'notes.max',
  type: 'number',
  default: 5,
  description: 'How many',
  ...fields,
});

/** The messages of every problem in a manifest declaring `settings`; none when it is valid. */
export function manifestProblems(settings: unknown[]): string[] {
  const parsed = extensionManifestSchema.safeParse({ name: 'notes', settings });

  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.message);
}
