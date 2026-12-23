import { describe, expect, it } from 'vitest';
import {
  CORE_COMPONENT_TYPES,
  WIRE_EXTENDED_COMPONENT_TYPES,
} from '../../view/component.constants.js';
import { coreComponentSchema } from '../../view/view-component.validator.js';
import { contractDefinitions, contractJsonSchema } from '../contract.utils.js';

type OpenBranch = {
  not: { properties: { type: { enum: string[] } }; required: string[] };
  properties: Record<string, unknown>;
  required: string[];
};

/** The loose branch of `ViewComponent`: the one object of its `anyOf` that is not the core `oneOf`. */
function openBranchOf(definitions: ReturnType<typeof contractDefinitions>): OpenBranch {
  const { anyOf } = definitions.ViewComponent as { anyOf: Record<string, unknown>[] };
  const open = anyOf.find((branch) => !('oneOf' in branch));

  if (!open) throw new Error('ViewComponent has no open branch');

  return open as unknown as OpenBranch;
}

describe('the discriminator of the core components', () => {
  it('is exactly CORE_COMPONENT_TYPES: a component added to one and not the other fails here', () => {
    const discriminators = coreComponentSchema.options.map((option) => option.shape.type.value);

    expect([...discriminators].sort()).toEqual([...CORE_COMPONENT_TYPES].sort());
  });
});

describe('the JSON Schema of the open branch of ViewComponent', () => {
  it('excludes every type with a schema on the wire, from the lists of them', () => {
    const { not } = openBranchOf(contractJsonSchema().$defs);

    expect(not.required).toEqual(['type']);
    expect(not.properties.type.enum).toEqual([
      ...CORE_COMPONENT_TYPES,
      ...WIRE_EXTENDED_COMPONENT_TYPES,
    ]);
  });

  it('types its id, alt, children and fallback, referencing ViewComponent under the document’s own prefix', () => {
    const json = openBranchOf(contractJsonSchema().$defs);
    const openapi = openBranchOf(contractDefinitions('#/components/schemas/'));

    expect(json.required).toEqual(['type']);
    expect(Object.keys(json.properties).sort()).toEqual([
      'alt',
      'children',
      'fallback',
      'id',
      'type',
    ]);
    expect(json.properties.fallback).toEqual({ $ref: '#/$defs/ViewComponent' });
    expect(json.properties.children).toMatchObject({
      type: 'array',
      maxItems: 100,
      items: { $ref: '#/$defs/ViewComponent' },
    });
    expect(openapi.properties.fallback).toEqual({ $ref: '#/components/schemas/ViewComponent' });
  });
});
