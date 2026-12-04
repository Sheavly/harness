import { jsonValueSchema } from '../extension/extension.validator.js';
import type { ApiRoute } from './api.types.js';

/**
 * The one open route of the API, part of `API_ROUTES`: it calls an action an extension of the
 * conversation serves. The typed route table stays closed; this entry is its single documented
 * door for what an extension adds. Its body and answer are any JSON value because the extension
 * declares the schemas of each of its actions (`serves.actions` in its `sheavly.json`, the
 * schemas in code) and the backend validates both sides against them, so the contract does not
 * describe an action, only the family.
 */
export const EXTENSION_ROUTES = {
  callExtensionAction: {
    effect: 'change',
    method: 'post',
    path: '/conversations/{id}/extensions/{extension}/{action}',
    summary:
      'Call an action an extension of the conversation serves, by extension name and action name (lowercase words joined by hyphens, both declared in the extension’s sheavly.json): the body is parsed with the action’s own request schema (a body that does not match is bad_request) and the answer is the action’s own response schema’s output, any JSON value. An extension or action the conversation does not have, or an extension that is not active in it, is not_found; an action that fails, times out or answers off its schema is internal, with no detail',
    body: jsonValueSchema,
    response: { status: 200, schema: jsonValueSchema },
  },
} as const satisfies Record<string, ApiRoute>;
