import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Fixture } from '@sheavly/ui-runtime/conformance/conformance.types';
import { conformanceFixtures } from '@sheavly/ui-runtime/testing/conformance-fixtures.fake';

const injection = conformanceFixtures().filter(({ name }) => name.startsWith('injection/'));

/**
 * The raw frame of a fixture as Ink writes it on a terminal that shows colour. Ink reads its
 * colour support when it loads, so everything is loaded again with colour forced on.
 */
async function rawFramesWithColour(fixtures: Fixture[]) {
  vi.stubEnv('FORCE_COLOR', '3');
  vi.resetModules();

  const { mountInkRawWith } = await import('../testing/ink-mount.fake.js');
  const { withoutOwnEscapes } = await import('../testing/draw-view.fake.js');
  const { terminalCatalogue } = await import('../terminal-catalogue.utils.js');
  const { strayControls } = await import('../../markdown/testing/terminal-escapes.fake.js');
  const mount = mountInkRawWith({ catalogue: terminalCatalogue });

  return fixtures.map((fixture) => {
    const raw = mount(fixture).visibleText();

    return { name: fixture.name, raw, stray: strayControls(withoutOwnEscapes(raw)) };
  });
}

describe('hostile strings through the whole Ink catalogue, colour forced on', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('has the injection fixtures of the kit to draw', () => {
    expect(injection.map(({ name }) => name)).toHaveLength(10);
  });

  it('draws in colour, so a leak is not hidden by a terminal that shows none', async () => {
    const frames = await rawFramesWithColour(injection);

    expect(frames.some(({ raw }) => raw.includes('\u001b['))).toBe(true);
  });

  it('leaves no control, bidi or zero-width character, nor an escape of anyone but ours, in any frame', async () => {
    const frames = await rawFramesWithColour(injection);

    expect(frames.map(({ name, stray }) => ({ name, stray }))).toEqual(
      injection.map(({ name }) => ({ name, stray: [] })),
    );
  });
});
