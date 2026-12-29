import { describe, expect, it } from 'vitest';
import { MAX_STACK_CHILDREN } from '@sheavly/protocol/view/component.constants';
import { degrade } from '@sheavly/protocol/view/degrade.utils';
import { mediaSchema } from '@sheavly/protocol/view/view-media.validator';
import { resolveCore } from '@sheavly/protocol/view/view-fallback.utils';
import { resolve } from '../resolve.utils.js';

const POSTER = '11111111-1111-4111-8111-111111111111';
const media = (more: Record<string, unknown> = {}) => ({
  type: 'media',
  id: 'page',
  alt: 'Live view of Example',
  source: { kind: 'frames', stream: 'browser.page' },
  aspect: { w: 1280, h: 800 },
  input: { action: { name: 'page-input' }, events: ['pointer', 'key'] },
  ...more,
});
const announced = (node: unknown, widthClass: 'narrow' | 'medium' | 'wide' = 'medium') =>
  resolve({ node, widthClass, media: true });
const text = (content: string) => ({ type: 'text', content });

describe('a UI that announced media gets a valid media component as it is', () => {
  it('keeps it at the root, as the schema parsed it', () => {
    expect(announced(media())).toEqual(mediaSchema.parse(media()));
  });

  it('keeps it in a stack, in a section and in a list, in their order, beside what they hold', () => {
    const tree = {
      type: 'stack',
      children: [
        text('before'),
        media({ id: 'a' }),
        { type: 'section', title: 'S', children: [media({ id: 'b' }), text('inside')] },
        { type: 'list', items: [text('item'), media({ id: 'c' })] },
      ],
    };
    const resolved = announced(tree);

    expect(JSON.parse(JSON.stringify(resolved))).toEqual({
      type: 'stack',
      children: [
        text('before'),
        mediaSchema.parse(media({ id: 'a' })),
        {
          type: 'section',
          title: 'S',
          children: [mediaSchema.parse(media({ id: 'b' })), text('inside')],
        },
        { type: 'list', items: [text('item'), mediaSchema.parse(media({ id: 'c' }))] },
      ],
    });
  });

  it('keeps one with no id and one with a poster, which `degrade` would have given a section', () => {
    const { id: _id, ...noId } = media();

    expect(announced(noId)).toMatchObject({ type: 'media', alt: 'Live view of Example' });
    expect(announced(media({ poster: POSTER }))).toMatchObject({ type: 'media', poster: POSTER });
  });

  it('still applies the width class to what is around it, and leaves the media alone', () => {
    const table = {
      type: 'table',
      columns: [
        { key: 'name', label: 'Name', priority: 1 },
        { key: 'size', label: 'Size', priority: 3 },
      ],
      rows: [{ id: 'r1', cells: { name: 'a', size: '1 KB' } }],
    };
    const narrow = announced({ type: 'stack', children: [table, media()] }, 'narrow');

    expect(JSON.stringify(narrow)).not.toContain('"size"');
    expect(narrow).toMatchObject({ children: [{ type: 'table' }, { type: 'media', id: 'page' }] });
  });

  it('is not fooled by a text that looks like the stand-in of a media component', () => {
    const resolved = announced({ type: 'stack', children: [media(), text('0'), text(':0')] });

    expect(JSON.stringify(resolved)).toContain('"content":"0"');
    expect(JSON.stringify(resolved)).toContain('"content":":0"');
  });
});

describe('everything else is exactly what the core makes of it', () => {
  it.each([
    ['not valid: a bad aspect', media({ aspect: { w: 0, h: 0 } })],
    ['not valid: a prop this version does not know', media({ extra: 1 })],
    ['not valid: a stream that is not a frames source', media({ source: { kind: 'x' } })],
    ['not valid: an input with no events', media({ input: { action: { name: 'a' }, events: [] } })],
    [
      'carrying a fallback of its own, which is not a prop of media',
      media({ fallback: text('f') }),
    ],
  ])('degrades a media component that is %s as a UI that announced nothing does', (_name, node) => {
    expect(announced({ type: 'stack', children: [node] })).toEqual(
      resolveCore({ type: 'stack', children: [node] }),
    );
  });

  it('degrades a valid media component for a UI that did not announce it, to its section', () => {
    const parsed = mediaSchema.parse(media({ poster: POSTER }));

    expect(resolve({ node: media({ poster: POSTER }), widthClass: 'medium' })).toEqual(
      degrade(parsed),
    );
    expect(resolve({ node: media(), widthClass: 'medium', media: false })).toEqual(
      resolveCore(media()),
    );
  });

  it('shows nothing a gated or unknown container holds, a media component included', () => {
    const gate = {
      type: 'confirmish',
      alt: 'A gate',
      children: [media({ id: 'hidden' }), { type: 'button', label: 'Delete everything' }],
    };
    const resolved = announced({ type: 'stack', children: [gate] });

    expect(resolved).toEqual(resolveCore({ type: 'stack', children: [gate] }));
    expect(JSON.stringify(resolved)).not.toContain('"media"');
  });

  it('does not look for media where the protocol allows none (the child of a confirm, a fallback)', () => {
    const tree = {
      type: 'stack',
      children: [
        { type: 'future', alt: 'Newer', fallback: media({ id: 'f' }) },
        { type: 'future', alt: 'Hidden', children: [media({ id: 'g' })] },
      ],
    };

    expect(announced(tree)).toEqual(resolveCore(tree));
  });

  it('never throws for a value that is not a tree, and shows the marker', () => {
    for (const node of [undefined, null, 'media', 5, { type: 'media' }, []]) {
      expect(announced(node)).toEqual(resolveCore(node));
    }
  });

  it('cuts a stack at the limit the core does, media included', () => {
    const children = Array.from({ length: MAX_STACK_CHILDREN + 5 }, (_, index) =>
      media({ id: `m${String(index)}`, alt: 'a' }),
    );
    const resolved = announced({ type: 'stack', children });
    const kept = (resolved as { children: { type: string }[] }).children;

    expect(kept).toHaveLength(MAX_STACK_CHILDREN);
    expect(kept.every((child) => child.type === 'media')).toBe(true);
  });
});
