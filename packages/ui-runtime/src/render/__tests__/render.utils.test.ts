import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { defineCatalogue } from '../../catalogue/catalogue.utils.js';
import { resolve } from '../../resolve/resolve.utils.js';
import { mediaComponent } from '../../testing/conformance-media.fake.js';
import { recordingCatalogue } from '../../testing/recording-catalogue.fake.js';
import { renderTree } from '../render.utils.js';

const confirm = {
  type: 'confirm',
  id: 'c',
  title: 'Sure?',
  message: 'm',
  confirmLabel: 'Yes',
  tone: 'danger',
  child: { type: 'button', id: 'b', label: 'Go', action: { name: 'go' } },
};

describe('renderTree', () => {
  it('calls the renderer of each component with its rendered children, parents first', () => {
    const { catalogue, calls } = recordingCatalogue();
    const root = resolve({
      widthClass: 'medium',
      node: {
        type: 'stack',
        children: [
          { type: 'section', title: 'S', children: [{ type: 'text', content: 'a' }, confirm] },
          { type: 'list', items: [{ type: 'divider' }] },
        ],
      },
    });

    expect(renderTree({ catalogue, root, widthClass: 'medium' })).toBe(
      'stack[section[text,confirm[button]],list[divider]]',
    );
    expect(calls).toEqual(['stack', 'section', 'text', 'confirm', 'button', 'list', 'divider']);
  });

  it('never calls a catalogue with anything but a core component, whatever the tree holds', () => {
    const { catalogue, calls } = recordingCatalogue();
    const root = resolve({
      widthClass: 'medium',
      node: {
        type: 'stack',
        children: [
          { type: 'row', children: [{ type: 'text', content: 'in a row' }] },
          {
            type: 'gate',
            children: [{ type: 'button', id: 'b', label: 'Go', action: { name: 'g' } }],
          },
          { type: 'text', content: 'x', glow: true },
          { type: 'sparkline', alt: 'a line' },
        ],
      },
    });

    renderTree({ catalogue, root, widthClass: 'medium' });

    expect(calls.length).toBeGreaterThan(1);
    expect(calls.every((type) => (CORE_COMPONENT_TYPES as readonly string[]).includes(type))).toBe(
      true,
    );
    expect(calls).not.toContain('button');
  });

  it('asks for the children only when the renderer does', () => {
    const { catalogue, calls } = recordingCatalogue();
    const lazy = defineCatalogue<string>({ ...catalogue, stack: () => 'a stack, drawn whole' });
    const root = resolve({
      widthClass: 'wide',
      node: { type: 'stack', children: [{ type: 'text', content: 'a' }] },
    });

    expect(renderTree({ catalogue: lazy, root, widthClass: 'wide' })).toBe('a stack, drawn whole');
    expect(calls).toEqual([]);
  });

  it('gives a renderer the width class and a way to render any component, a cell included', () => {
    const { catalogue } = recordingCatalogue();
    const draws = defineCatalogue<string>({
      ...catalogue,
      table: ({ component, context }) =>
        component.columns
          .map(({ label }) =>
            context.render({ type: 'text', content: label } satisfies ViewComponent),
          )
          .concat(context.widthClass)
          .join(','),
    });
    const root = resolve({
      widthClass: 'narrow',
      node: { type: 'table', columns: [{ key: 'a', label: 'A' }], rows: [] },
    });

    expect(renderTree({ catalogue: draws, root, widthClass: 'narrow' })).toBe('text,narrow');
  });
});

describe('renderTree and a media component kept for a UI that announced media', () => {
  const media = mediaComponent({ source: { kind: 'frames', stream: 'browser.page' } });
  const kept = (node: unknown) => resolve({ node, widthClass: 'medium', media: true });

  it('hands the component itself to the renderer the catalogue has for it', () => {
    const { catalogue } = recordingCatalogue();
    const types: string[] = [];
    const drawsMedia = defineCatalogue<string>({
      ...catalogue,
      media: ({ component }) => {
        types.push(component.type);

        return 'live';
      },
    });
    const root = kept({ type: 'stack', children: [media] });

    expect(renderTree({ catalogue: drawsMedia, root, widthClass: 'medium' })).toBe('stack[live]');
    expect(types).toEqual(['media']);
  });

  it.each([
    ['in a stack', { type: 'stack', children: [media] }],
    ['at the root', media],
    ['in a section', { type: 'section', title: 'S', children: [media] }],
    ['in a list', { type: 'list', items: [media] }],
  ])('draws its degradation when the catalogue has no renderer for it, %s', (_name, node) => {
    const { catalogue, calls } = recordingCatalogue();
    const root = kept(node);

    expect(JSON.stringify(root)).toContain('"type":"media"');

    const drawn = renderTree({ catalogue, root, widthClass: 'medium' });

    expect(drawn).toBe(
      renderTree({
        catalogue,
        root: resolve({ node, widthClass: 'medium' }),
        widthClass: 'medium',
      }),
    );
    expect(calls).toContain('section');
    expect(calls).not.toContain('media');
    expect(calls.every((type) => (CORE_COMPONENT_TYPES as readonly string[]).includes(type))).toBe(
      true,
    );
  });

  it('does not take an inherited renderer for one the catalogue has', () => {
    const { catalogue } = recordingCatalogue();
    const inherited = Object.create({ media: () => 'from a prototype' }) as typeof catalogue;

    Object.assign(inherited, catalogue);

    expect(renderTree({ catalogue: inherited, root: kept(media), widthClass: 'medium' })).not.toBe(
      'from a prototype',
    );
  });
});
