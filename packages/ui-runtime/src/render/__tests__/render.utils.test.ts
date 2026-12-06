import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { defineCatalogue } from '../../catalogue/catalogue.utils.js';
import { resolve } from '../../resolve/resolve.utils.js';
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
