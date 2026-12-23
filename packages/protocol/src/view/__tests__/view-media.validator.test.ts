import { describe, expect, it } from 'vitest';
import { componentSchema } from '../view-component.validator.js';
import { mediaSchema } from '../view-media.validator.js';
import { validateView, validateWireView } from '../view-validate.utils.js';

const POSTER = '11111111-1111-4111-8111-111111111111';
const media = {
  type: 'media',
  id: 'page',
  alt: 'Live view of Example',
  source: { kind: 'frames', stream: 'browser.page' },
  aspect: { w: 1280, h: 800 },
  poster: POSTER,
  input: {
    action: { name: 'page-input' },
    events: ['pointer', 'wheel', 'key', 'text'],
    maxRate: 30,
  },
};

const accepts = (value: unknown) => mediaSchema.safeParse(value).success;
const stack = (...children: unknown[]) => ({ type: 'stack', children });

describe('the media schema', () => {
  it('takes a stream, an alt, an aspect, and optionally a poster and the input it forwards', () => {
    expect(accepts(media)).toBe(true);

    const { poster: _poster, input: _input, id: _id, ...bare } = media;

    expect(accepts(bare)).toBe(true);
  });

  it('is strict: a prop of its own is refused', () => {
    expect(accepts({ ...media, autoplay: true })).toBe(false);
    expect(accepts({ ...media, input: { ...media.input, extra: 1 } })).toBe(false);
  });

  it('binds only a frames source', () => {
    expect(accepts({ ...media, source: { kind: 'node-output', node: 'c1' } })).toBe(false);
    expect(accepts({ ...media, source: { kind: 'frames', stream: 'page' } })).toBe(false);
    expect(accepts({ ...media, source: undefined })).toBe(false);
  });

  it('requires an alt of 1 to 500 characters, and an id of at most 56 so its degradation can derive ids', () => {
    expect(accepts({ ...media, alt: '' })).toBe(false);
    expect(accepts({ ...media, alt: 'a'.repeat(501) })).toBe(false);
    expect(accepts({ ...media, alt: 'a'.repeat(500) })).toBe(true);
    expect(accepts({ ...media, id: 'a'.repeat(56) })).toBe(true);
    expect(accepts({ ...media, id: 'a'.repeat(57) })).toBe(false);
  });

  it('bounds the aspect to whole numbers from 1 to 10,000', () => {
    expect(accepts({ ...media, aspect: { w: 10_000, h: 1 } })).toBe(true);

    for (const aspect of [{ w: 0, h: 1 }, { w: 1, h: 10_001 }, { w: 1.5, h: 1 }, { w: 1 }]) {
      expect(accepts({ ...media, aspect })).toBe(false);
    }
  });

  it('takes a poster that is an attachment reference only', () => {
    expect(accepts({ ...media, poster: 'https://example.com/p.png' })).toBe(false);
    expect(accepts({ ...media, poster: { attachment: POSTER } })).toBe(false);
  });
});

describe('the input a media component forwards', () => {
  const withInput = (input: unknown) => accepts({ ...media, input });
  const action = { name: 'page-input' };

  it('names an action and at least one kind of event, each once', () => {
    expect(withInput({ action, events: ['pointer'] })).toBe(true);
    expect(withInput({ action, events: [] })).toBe(false);
    expect(withInput({ action, events: ['pointer', 'pointer'] })).toBe(false);
    expect(withInput({ action, events: ['touch'] })).toBe(false);
    expect(withInput({ events: ['pointer'] })).toBe(false);
  });

  it('asks for at most 30 batches a second', () => {
    expect(withInput({ action, events: ['key'], maxRate: 30 })).toBe(true);
    expect(withInput({ action, events: ['key'], maxRate: 31 })).toBe(false);
    expect(withInput({ action, events: ['key'], maxRate: 0 })).toBe(false);
    expect(withInput({ action, events: ['key'], maxRate: 2.5 })).toBe(false);
  });
});

describe('a view that holds media', () => {
  it('is valid where a container holds components, through both validators', () => {
    expect(validateView(stack(media))).toEqual([]);
    expect(validateWireView(stack(media))).toEqual([]);
    expect(componentSchema.parse(stack(media))).toEqual(stack(media));
  });

  it('refuses a malformed media with the path of the part, not as an unknown component', () => {
    expect(validateView(stack({ ...media, aspect: { w: 0, h: 1 } }))).toEqual([
      { path: 'root.children.0.aspect.w', code: 'invalid_type' },
    ]);
    expect(validateWireView(stack({ type: 'media' }))).toEqual([
      { path: 'root.children.0.alt', code: 'invalid_type' },
      { path: 'root.children.0.source', code: 'invalid_type' },
      { path: 'root.children.0.aspect', code: 'invalid_type' },
    ]);
  });

  it('counts media with the others and keeps its id unique', () => {
    expect(validateView(stack(media, { ...media }))).toEqual([
      { path: 'root.children.1', code: 'duplicate_id' },
    ]);
  });

  it('is refused where only a core component fits: a table cell, a kv value, a confirm child', () => {
    const cell = {
      type: 'table',
      columns: [{ key: 'a', label: 'A' }],
      rows: [{ cells: { a: media } }],
    };
    const kv = { type: 'kv', items: [{ label: 'x', value: media }] };
    const confirm = {
      type: 'confirm',
      title: 'Sure?',
      message: 'm',
      confirmLabel: 'Yes',
      child: media,
    };

    for (const view of [cell, kv, confirm]) {
      expect(validateView(view).map(({ code }) => code)).toContain('unknown_component');
      expect(validateWireView(view).map(({ code }) => code)).toContain('unknown_component');
    }
  });

  it('is not a log source: a log binds nodes only', () => {
    const log = { type: 'log', source: { kind: 'frames', stream: 'browser.page' } };

    expect(validateView(stack(log)).length).toBeGreaterThan(0);
  });
});
