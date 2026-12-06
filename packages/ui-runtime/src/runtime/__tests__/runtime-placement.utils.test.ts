import { describe, expect, it } from 'vitest';
import type { ResolvedView } from '../runtime.types.js';
import { byPlacement, placeOn, viewId } from '../runtime-placement.utils.js';

const bar = { type: 'progress', state: 'running', value: 0.5 } as const;
const label = { type: 'text', content: 'x' } as const;

const viewOf = (placedAt: number, key: string, owner: ResolvedView['owner']): ResolvedView => ({
  owner,
  key,
  surface: 'transcript',
  declaredSurface: 'transcript',
  rev: 1,
  placedAt,
  root: label,
});

describe('viewId', () => {
  it('tells owners and keys apart', () => {
    const ids = [
      viewId({ owner: { by: 'harness' }, key: 'a' }),
      viewId({ owner: { by: 'extension', extension: 'harness' }, key: 'a' }),
      viewId({ owner: { by: 'extension', extension: 'build' }, key: 'a' }),
      viewId({ owner: { by: 'extension', extension: 'build' }, key: 'b' }),
    ];

    expect(new Set(ids).size).toBe(4);
  });
});

describe('placeOn', () => {
  it('always draws the transcript', () => {
    expect(placeOn({ declared: 'transcript', root: label, surfaces: [] })).toBe('transcript');
  });

  it('draws a status on the status line only when the UI has one and the root is a line', () => {
    const status = (root: Parameters<typeof placeOn>[0]['root'], surfaces: ['status'] | []) =>
      placeOn({ declared: 'status', root, surfaces });

    expect(status(bar, ['status'])).toBe('status');
    expect(status({ type: 'stack', children: [label, bar] }, ['status'])).toBe('status');
    expect(
      status({ type: 'stack', children: [{ type: 'stack', children: [label] }] }, ['status']),
    ).toBe('status');
    expect(status({ type: 'stack', children: [{ type: 'divider' }] }, ['status'])).toBe(
      'transcript',
    );
    expect(status({ type: 'divider' }, ['status'])).toBe('transcript');
    expect(status(bar, [])).toBe('transcript');
  });

  it('draws a panel and a notification where the UI has them, else falls back', () => {
    expect(placeOn({ declared: 'panel', root: label, surfaces: ['panel'] })).toBe('panel');
    expect(placeOn({ declared: 'panel', root: label, surfaces: ['status'] })).toBe('transcript');
    expect(
      placeOn({ declared: 'notification', root: label, surfaces: ['notification', 'status'] }),
    ).toBe('notification');
    expect(placeOn({ declared: 'notification', root: label, surfaces: ['status'] })).toBe('status');
    expect(placeOn({ declared: 'notification', root: label, surfaces: [] })).toBe('transcript');
  });
});

describe('byPlacement', () => {
  it('orders by placedAt, then owner and key, and is total', () => {
    const harness = { by: 'harness' } as const;
    const build = { by: 'extension', extension: 'build' } as const;
    const views = [
      viewOf(5, 'b', build),
      viewOf(5, 'a', build),
      viewOf(5, 'z', harness),
      viewOf(1, 'z', build),
    ];

    const ordered = views.sort((a, b) => byPlacement({ a, b }));

    expect(ordered.map(({ placedAt, key }) => `${String(placedAt)}${key}`)).toEqual([
      '1z',
      '5a',
      '5b',
      '5z',
    ]);
    expect(byPlacement({ a: viewOf(1, 'k', harness), b: viewOf(1, 'k', harness) })).toBe(0);
  });
});
