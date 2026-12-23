import type { z } from 'zod';
import {
  CORE_COMPONENT_TYPES,
  MAX_STACK_CHILDREN,
  WIRE_EXTENDED_COMPONENT_TYPES,
} from '../view/component.constants.js';
import { COMPONENT_ID_PATTERN, MAX_ALT_CHARS } from '../view/view.constants.js';

/**
 * Makes the JSON Schema of the loose branch of `ViewComponent` (a component of a type this version
 * does not know, `opaqueComponentTypeSchema`) say what the branch holds, as far as JSON Schema
 * can: it must NOT match a core type, so a malformed core component is refused by the schema
 * alone, and its `id`, `alt`, `children` and `fallback` have their own shapes. The core types
 * come from `CORE_COMPONENT_TYPES`, never a second list. It cannot say that an unknown type is
 * refused where only a core component fits (a table cell, a `kv` value, an action, a `confirm`'s
 * child): those places reference the core components alone, so it never reaches them.
 */
export function describeOpenComponent(params: {
  jsonSchema: z.core.JSONSchema.BaseSchema;
  prefix: string;
}): void {
  const { jsonSchema, prefix } = params;
  const component = { $ref: `${prefix}ViewComponent` };

  jsonSchema.properties = {
    ...jsonSchema.properties,
    id: { type: 'string', pattern: COMPONENT_ID_PATTERN.source },
    alt: { type: 'string', maxLength: MAX_ALT_CHARS },
    children: { type: 'array', maxItems: MAX_STACK_CHILDREN, items: component },
    fallback: component,
  };
  jsonSchema.not = {
    properties: { type: { enum: [...CORE_COMPONENT_TYPES, ...WIRE_EXTENDED_COMPONENT_TYPES] } },
    required: ['type'],
  };
}
