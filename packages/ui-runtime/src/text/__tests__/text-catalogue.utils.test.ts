import { describe, expect, it } from 'vitest';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import { capabilitiesOf } from '../../catalogue/catalogue.utils.js';
import { renderTree } from '../../render/render.utils.js';
import { resolve } from '../../resolve/resolve.utils.js';
import { coreSamples } from '../../testing/core-samples.fake.js';
import { textCatalogue } from '../text-catalogue.utils.js';

const samples = coreSamples();

describe('the samples every text test starts from', () => {
  it.each(CORE_COMPONENT_TYPES)('hold a valid %s, of that type', (type) => {
    expect(samples[type].type).toBe(type);
    expect(validateView(samples[type])).toEqual([]);
  });
});

describe('textCatalogue', () => {
  it('has a renderer for every core component and announces no extended one', () => {
    const catalogue = textCatalogue();

    expect(CORE_COMPONENT_TYPES.every((type) => typeof catalogue[type] === 'function')).toBe(true);
    expect(capabilitiesOf({ catalogue }).components).toEqual([]);
  });

  it.each(CORE_COMPONENT_TYPES)(
    'draws a %s as the protocol’s viewText of the resolved tree, and nothing else',
    (type) => {
      const root = resolve({ node: samples[type], widthClass: 'medium' });

      expect(renderTree({ catalogue: textCatalogue(), root, widthClass: 'medium' })).toBe(
        viewText(root),
      );
      expect(viewText(root)).not.toBe('');
    },
  );

  it('draws a tree of every core component at its root, as one canonical text', () => {
    const root = resolve({
      node: { type: 'stack', children: Object.values(samples).filter(({ id }) => id !== 'go') },
      widthClass: 'wide',
    });

    expect(renderTree({ catalogue: textCatalogue(), root, widthClass: 'wide' })).toBe(
      viewText(root),
    );
  });

  it('draws what resolve left of an unknown component, a gate’s children never among it', () => {
    const root = resolve({
      node: {
        type: 'stack',
        children: [
          { type: 'gate', children: [samples.button] },
          { type: 'sparkline', alt: 'a rising line' },
        ],
      },
      widthClass: 'medium',
    });
    const text = renderTree({ catalogue: textCatalogue(), root, widthClass: 'medium' });

    expect(text).toBe('[gate not shown]\na rising line');
    expect(text).not.toContain('[Go]');
  });

  it('cleans escapes and bidi controls from what an author wrote, as viewText does', () => {
    const root = resolve({
      node: { type: 'text', content: 'ok\u001b]0;pwned\u0007\u001b[31m red\u001b[0m\u202Eevil' },
      widthClass: 'medium',
    });

    expect(renderTree({ catalogue: textCatalogue(), root, widthClass: 'medium' })).toBe(
      'ok redevil',
    );
  });
});
