import { describe, expect, it } from 'vitest';
import { EXTENDED_COMPONENT_TYPES } from '../../view/component.constants.js';
import { VIEW_SURFACES } from '../../views/views.constants.js';
import { MAX_UI_COMPONENTS } from '../subscription.constants.js';
import type { AttachedUiCapabilities } from '../subscription.types.js';
import { subscribeRequestSchema } from '../subscription.validator.js';
import { attachedUiCapabilitiesSchema } from '../ui-capabilities.validator.js';

const capable: AttachedUiCapabilities = {
  catalogue: { major: 1, minor: 0 },
  components: ['row', 'media'],
  surfaces: ['status', 'prompt'],
  sources: ['frames'],
  input: ['pointer', 'key'],
};
const asks = (channels: string[], more: object = {}) => ({
  subscriptions: channels.map((channel) => ({ channel, from: 'snapshot' })),
  ...more,
});
const acceptsUi = (value: unknown) => attachedUiCapabilitiesSchema.safeParse(value).success;
const accepts = (value: unknown) => subscribeRequestSchema.safeParse(value).success;

describe('the capabilities a UI sends with a subscription', () => {
  it('accepts every field with its values', () => {
    expect(acceptsUi(capable)).toBe(true);
  });

  it('accepts empty lists: a UI that draws the core components only', () => {
    expect(acceptsUi({ ...capable, components: [], surfaces: [], sources: [], input: [] })).toBe(
      true,
    );
  });

  it('accepts every extended component, and every optional surface of the views channel', () => {
    const surfaces = VIEW_SURFACES.filter((surface) => surface !== 'transcript');

    expect(acceptsUi({ ...capable, components: [...EXTENDED_COMPONENT_TYPES], surfaces })).toBe(
      true,
    );
  });

  it.each([
    ['a missing catalogue', { ...capable, catalogue: undefined }],
    ['a missing components list', { ...capable, components: undefined }],
    ['a missing surfaces list', { ...capable, surfaces: undefined }],
    ['a missing sources list', { ...capable, sources: undefined }],
    ['a missing input list', { ...capable, input: undefined }],
    ['a catalogue major that is not 1', { ...capable, catalogue: { major: 2, minor: 0 } }],
    ['a negative minor', { ...capable, catalogue: { major: 1, minor: -1 } }],
    ['a fractional minor', { ...capable, catalogue: { major: 1, minor: 0.5 } }],
    ['a catalogue without a minor', { ...capable, catalogue: { major: 1 } }],
    [
      'a catalogue with a field it does not know',
      { ...capable, catalogue: { major: 1, minor: 0, x: 1 } },
    ],
    ['a core component, which is implied', { ...capable, components: ['text'] }],
    ['a component it does not know', { ...capable, components: ['hologram'] }],
    ['the transcript surface, which is implied', { ...capable, surfaces: ['transcript'] }],
    ['a surface it does not know', { ...capable, surfaces: ['sidebar'] }],
    ['a source it does not know', { ...capable, sources: ['stdout'] }],
    ['an input it does not know', { ...capable, input: ['voice'] }],
    ['a field it does not know', { ...capable, extra: true }],
    ['a component named twice', { ...capable, components: ['row', 'row'] }],
    ['a surface named twice', { ...capable, surfaces: ['panel', 'panel'] }],
    ['a source named twice', { ...capable, sources: ['frames', 'frames'] }],
    ['an input named twice', { ...capable, input: ['key', 'key'] }],
    ['a list that is not one', { ...capable, input: 'key' }],
    ['null', null],
  ])('refuses %s', (_name, value) => {
    expect(acceptsUi(value)).toBe(false);
  });

  it('refuses more components than the bound, even when none repeats', () => {
    const over = Array.from({ length: MAX_UI_COMPONENTS + 1 }, () => 'row');
    const result = attachedUiCapabilitiesSchema.safeParse({ ...capable, components: over });

    expect(result.success).toBe(false);
    expect(result.error?.issues.map(({ code }) => code)).toContain('too_big');
  });
});

describe('a subscribe request with capabilities', () => {
  it('accepts them with the views channel, alone or with the tree', () => {
    expect(accepts(asks(['views'], { ui: capable }))).toBe(true);
    expect(accepts(asks(['tree', 'views'], { ui: capable, approvals: true }))).toBe(true);
  });

  it('still accepts an older request that sends none', () => {
    expect(accepts(asks(['views']))).toBe(true);
    expect(accepts(asks(['tree']))).toBe(true);
  });

  it('refuses them when the views channel is not followed, as approvals need the tree', () => {
    expect(accepts(asks(['tree'], { ui: capable }))).toBe(false);
    expect(accepts(asks(['usage', 'agent-1'], { ui: capable }))).toBe(false);
  });

  it('refuses capabilities that are not valid, naming the field', () => {
    const result = subscribeRequestSchema.safeParse(
      asks(['views'], { ui: { ...capable, input: ['voice'] } }),
    );

    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path.slice(0, 2)).toEqual(['ui', 'input']);
  });

  it('keeps what it was sent, so the host reads the same sets back', () => {
    const parsed = subscribeRequestSchema.parse(asks(['views'], { ui: capable }));

    expect(parsed.ui).toEqual(capable);
  });
});
