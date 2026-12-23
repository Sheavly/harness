import { describe, expect, it } from 'vitest';
import { degrade } from '../degrade.utils.js';
import { WIRE_EXTENDED_COMPONENT_TYPES } from '../component.constants.js';
import { coreComponentSchema } from '../view-component.validator.js';
import { mediaSchema } from '../view-media.validator.js';
import { resolveCore } from '../view-fallback.utils.js';
import { viewText } from '../view-text.utils.js';

const POSTER = '11111111-1111-4111-8111-111111111111';
const base = {
  type: 'media',
  alt: 'Live view of Example',
  source: { kind: 'frames', stream: 'browser.page' },
  aspect: { w: 1280, h: 800 },
};
const parsed = (extra: Record<string, unknown> = {}) => mediaSchema.parse({ ...base, ...extra });
const note = { type: 'text', content: 'live view not available here', tone: 'muted' };

describe('degrade(media)', () => {
  it('is a section titled by the alt with the note', () => {
    expect(degrade(parsed())).toEqual({
      type: 'section',
      title: 'Live view of Example',
      children: [note],
    });
  });

  it('holds the poster as an image before the note, with a derived id', () => {
    expect(degrade(parsed({ id: 'page', poster: POSTER }))).toEqual({
      type: 'section',
      id: 'page',
      title: 'Live view of Example',
      children: [
        { type: 'image', id: 'page-poster', alt: 'Live view of Example', attachment: POSTER },
        note,
      ],
    });
  });

  it('keeps the original id on its root and gives no id to a child when it has none', () => {
    const [image] = degrade(parsed({ poster: POSTER })).children;

    expect(degrade(parsed({ id: 'page' })).id).toBe('page');
    expect(image).not.toHaveProperty('id');
  });

  it('carries no alt of its own, so its text is the title, the poster and the note', () => {
    const section = degrade(parsed({ poster: POSTER }));

    expect(section).not.toHaveProperty('alt');
    expect(viewText(section)).toBe(
      '## Live view of Example\n  [image: Live view of Example]\n  live view not available here',
    );
  });

  it('derives an id that fits at the longest id a media component may have', () => {
    const id = 'a'.repeat(56);
    const [image] = degrade(parsed({ id, poster: POSTER })).children;

    expect(image).toMatchObject({ id: `${id}-poster` });
  });

  it('forwards no input: nothing it produces is interactive', () => {
    const section = degrade(parsed({ input: { action: { name: 'go' }, events: ['key'] } }));

    expect(JSON.stringify(section)).not.toContain('go');
    expect(section.children.every((child) => child.type !== 'button')).toBe(true);
  });

  it('is core: the chain of degradations ends in a core component, for every type that has one', () => {
    const samples: Record<(typeof WIRE_EXTENDED_COMPONENT_TYPES)[number], unknown> = {
      media: degrade(parsed({ id: 'page', poster: POSTER })),
    };

    for (const type of WIRE_EXTENDED_COMPONENT_TYPES) {
      expect(coreComponentSchema.safeParse(samples[type]).success).toBe(true);
    }
  });
});

describe('resolveCore of a media component', () => {
  it('is its degradation', () => {
    const media = { ...base, id: 'page', poster: POSTER };

    expect(resolveCore(media)).toEqual(degrade(parsed({ id: 'page', poster: POSTER })));
  });

  it('shows no media of a malformed one: its alt, else a marker, never its input', () => {
    expect(resolveCore({ ...base, aspect: { w: 0, h: 0 } })).toEqual({
      type: 'text',
      content: 'Live view of Example',
    });
    expect(resolveCore({ type: 'media' })).toEqual({
      type: 'text',
      content: '[media not shown]',
      tone: 'muted',
    });
  });

  it('degrades a media component inside a container, in place', () => {
    const resolved = resolveCore({ type: 'stack', children: [{ ...base, id: 'page' }] });

    expect(resolved).toEqual({
      type: 'stack',
      children: [{ type: 'section', id: 'page', title: 'Live view of Example', children: [note] }],
    });
  });
});
