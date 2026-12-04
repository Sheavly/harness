import { ExtensionEmitError } from '../errors/emit.errors.js';

/** Throws the `ExtensionEmitError` for a contribution whose name or version is not valid. */
export function invalidContribution(params: {
  extension: string;
  name: string;
  problem: string;
}): never {
  throw new ExtensionEmitError({
    ...params,
    emitted: params.name,
    failure: 'invalid-contribution',
  });
}

/**
 * Whether `schema` can be used as a zod schema: an object or function with a `safeParse`
 * function. It is duck-typed so a second copy of zod in an extension still passes.
 */
export function hasSafeParse(schema: unknown): boolean {
  const isObject = (typeof schema === 'object' && schema !== null) || typeof schema === 'function';

  return isObject && 'safeParse' in schema && typeof schema.safeParse === 'function';
}
