import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StatusInfo } from '../../tui/tui.types.js';
import { THEMES } from '../../theme/theme.constants.js';

const info: StatusInfo = {
  state: 'ready',
  model: 'Fast',
  mode: 'ask',
  tasks: 0,
  context: { used: 12_000, window: 300_000 },
};

/**
 * The footer as Ink draws it on a terminal that shows colour. Ink's colour support is read from
 * the environment when it loads, so it is loaded again with colour forced on.
 */
async function drawnWithColour(params: { noColor: boolean; state?: StatusInfo['state'] }) {
  vi.stubEnv('FORCE_COLOR', '3');
  vi.resetModules();

  const { createElement } = await import('react');
  const { renderToString } = await import('ink');
  const { Activity } = await import('../activity.component.js');

  return renderToString(
    createElement(Activity, {
      ...info,
      state: params.state ?? 'ready',
      colors: THEMES.default,
      columns: 120,
      reducedMotion: true,
      noColor: params.noColor,
    }),
  );
}

describe('Activity colour', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it('colours the line by its tones when colour is allowed', async () => {
    expect(await drawnWithColour({ noColor: false })).toContain('\u001b[');
  });

  it.each(['ready', 'working'] as const)(
    'draws no escape at all with no colour, and keeps the %s marker',
    async (state) => {
      const drawn = await drawnWithColour({ noColor: true, state });

      expect(drawn).not.toContain('\u001b');
      expect(drawn).toContain(`● ${state}`);
      expect(drawn).toContain('context 12.0k / 300k');
    },
  );
});
