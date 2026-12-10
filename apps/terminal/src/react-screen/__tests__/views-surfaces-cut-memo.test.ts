import { describe, expect, it, vi } from 'vitest';
import { VIEWS_REDRAW_MS } from '../../views/view-placer.constants.js';
import { statusViewText } from '../../views/status-text.utils.js';
import { textRoot, useFakeViewTimers, viewsWorld } from '../../testing/views-footer.fake.js';

// The spy wraps the real maker, so what it makes is unchanged and only its calls are counted.
vi.mock('../../views/status-text.utils.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();

  return { ...actual, statusViewText: vi.fn(actual.statusViewText as typeof statusViewText) };
});

useFakeViewTimers();

describe('the cut of a view segment', () => {
  it('makes its text once for the same room, and again for another', () => {
    const world = viewsWorld({ columns: 200 });

    world.put({ root: textRoot('compiling a great many things'), surface: 'status' });
    world.advance(VIEWS_REDRAW_MS);

    const cut = world.footer.status({ columns: 200 }).status[0]?.cut;
    const made = vi.mocked(statusViewText);

    expect(cut).toBeDefined();

    made.mockClear();
    const first = cut?.(20);
    const again = cut?.(20);

    expect(again).toBe(first);
    expect(made).toHaveBeenCalledTimes(1);

    cut?.(21);

    expect(made).toHaveBeenCalledTimes(2);
  });
});
