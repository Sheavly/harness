import { EXTENSION_LANGUAGES, LANGUAGES } from './code-languages.constants.js';
import type { CodeLanguage } from './markdown.types.js';

// Built once: the keyword sets are read for every highlighted block, and the specs never change.
const READY_LANGUAGES: Record<string, CodeLanguage> = Object.fromEntries(
  Object.entries(LANGUAGES).map(([tag, spec]) => [
    tag,
    { ...spec, keywords: new Set(spec.keywords.split(' ')) },
  ]),
);

/** The language a fence's tag names, or `undefined` when it is untagged or not one we colour. */
export function languageFor(tag: string | undefined): CodeLanguage | undefined {
  if (tag === undefined) return undefined;

  const key = tag.toLowerCase();

  return Object.hasOwn(READY_LANGUAGES, key) ? READY_LANGUAGES[key] : undefined;
}

/**
 * The tag of the language a source file's extension names (`src/a.ts` is `ts`), or `undefined`
 * for any other file: a path is only a hint, so an unknown extension is not guessed at.
 */
export function languageOfPath(path: string): string | undefined {
  const dot = path.lastIndexOf('.');

  if (dot < 0 || path.lastIndexOf('/') > dot) return undefined;

  const extension = path.slice(dot).toLowerCase();

  return Object.hasOwn(EXTENSION_LANGUAGES, extension) ? EXTENSION_LANGUAGES[extension] : undefined;
}
