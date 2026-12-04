import {
  EXTENSION_NAME_PATTERN,
  MAX_EXTENSION_NAME_CHARS,
} from '@sheavly/protocol/extension/extension.constants';
import type { ActionContribution } from '../action/action.types.js';
import { ExtensionUnservedError } from '../errors/manifest.errors.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import type { CheckedEntry } from './extension-host.types.js';
import { hasSafeParse, invalidContribution } from './contribution-check.utils.js';

/**
 * An action as the host will merge and call it: its name read once and a kebab name (the route
 * carries the extension's name, so it is not repeated), both schemas zod schemas (held by
 * reference; the host cannot copy a schema) and a handler that is a function, which the frozen
 * copy delegates to when called, as a tool's `execute` is. A failure is the extension's, naming it.
 */
export function checkedAction(params: { extension: string; action: ActionContribution }): {
  name: string;
  item: ActionContribution;
} {
  const { extension, action } = params;
  const { name, request, response, handler } = action;
  const invalid = (problem: string) => invalidContribution({ extension, name, problem });

  if (!EXTENSION_NAME_PATTERN.test(name) || name.length > MAX_EXTENSION_NAME_CHARS) {
    invalid('its name must be lowercase words joined by hyphens');
  }

  if (!hasSafeParse(request)) invalid('its request must be a zod schema');

  if (!hasSafeParse(response)) invalid('its response must be a zod schema');

  if (typeof handler !== 'function') invalid('its handler must be a function');

  return {
    name,
    item: Object.freeze({
      name,
      request,
      response,
      handler: (given) => action.handler(given),
    }),
  };
}

/**
 * Throws an `ExtensionUnservedError` for the first action the manifest lists in `serves.actions`
 * that `activate` did not contribute: what an installer reads is what the extension serves, so a
 * listed action with no handler is a mistake, not an option.
 */
export function assertEveryActionServed(params: {
  manifest: ExtensionManifest;
  entries: readonly CheckedEntry<ActionContribution>[];
}): void {
  const { manifest, entries } = params;
  const served = new Set(entries.map((entry) => entry.name));
  const missing = manifest.serves.actions.find((name) => !served.has(name));

  if (missing !== undefined) {
    throw new ExtensionUnservedError({ extension: manifest.name, action: missing });
  }
}
