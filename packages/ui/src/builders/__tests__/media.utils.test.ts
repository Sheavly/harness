import { describe, expect, it } from 'vitest';
import { validateView } from '@sheavly/protocol/view/view-validate.utils';
import { normaliseView } from '../../normalise/normalise.utils.js';
import { ui } from '../builders.utils.js';

const source = { kind: 'frames', stream: 'browser.page' } as const;
const aspect = { w: 1280, h: 800 };

describe('ui.media', () => {
  it('is the wire component, with the action of its input as a reference', () => {
    expect(
      ui.media({
        id: 'page',
        alt: 'Live page',
        source,
        aspect,
        input: { action: 'page-input', events: ['pointer', 'wheel', 'key', 'text'], maxRate: 30 },
      }),
    ).toEqual({
      type: 'media',
      id: 'page',
      alt: 'Live page',
      source,
      aspect,
      input: {
        action: { name: 'page-input' },
        events: ['pointer', 'wheel', 'key', 'text'],
        maxRate: 30,
      },
    });
  });

  it('keeps an action given as a reference, with its payload', () => {
    const media = ui.media({
      alt: 'Live page',
      source,
      aspect,
      input: { action: { name: 'page-input', payload: { tab: 1 } }, events: ['key'] },
    });

    expect(media.input?.action).toEqual({ name: 'page-input', payload: { tab: 1 } });
  });

  it('writes no input when it has none, and fills no default', () => {
    expect(ui.media({ alt: 'Live page', source, aspect })).toEqual({
      type: 'media',
      alt: 'Live page',
      source,
      aspect,
    });
  });

  it('is accepted by the wire inside a container and normalises to itself', () => {
    const view = ui.stack(ui.media({ id: 'page', alt: 'Live page', source, aspect }));

    expect(validateView(view)).toEqual([]);
    expect(normaliseView(view)).toEqual({ ok: true, view });
  });

  it('is refused at its own part when it is not valid', () => {
    const view = ui.stack(ui.media({ alt: '', source, aspect: { w: 0, h: 1 } }));

    expect(normaliseView(view)).toEqual({
      ok: false,
      issues: [
        { path: 'root.children.0.alt', code: 'invalid_type' },
        { path: 'root.children.0.aspect.w', code: 'invalid_type' },
      ],
    });
  });
});
