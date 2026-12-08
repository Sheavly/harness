import { stripVTControlCharacters } from 'node:util';
import { renderToString } from 'ink';
import { describe, expect, it } from 'vitest';
import { TONES } from '@sheavly/protocol/view/view.constants';
import type { ViewTone } from '@sheavly/protocol/view/view.types';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { terminalBlock } from '../safe-lines.utils.js';
import { ViewEnvironment } from '../view-environment.component.js';
import { ViewText } from '../view-text.component.js';

function drawn(params: { tone: ViewTone; theme: 'default' | 'colorblind'; noColor: boolean }) {
  const { tone, theme, noColor } = params;

  return stripVTControlCharacters(
    renderToString(
      <ViewEnvironment columns={40} palette={createPalette(THEMES[theme])} noColor={noColor}>
        <ViewText text={terminalBlock('same words')} tone={tone} />
      </ViewEnvironment>,
      { columns: 40 },
    ),
  );
}

describe('ViewText tones', () => {
  it.each([
    { theme: 'default', noColor: true },
    { theme: 'colorblind', noColor: false },
    { theme: 'colorblind', noColor: true },
  ] as const)(
    'tells all seven tones apart by their text alone ($theme, noColor $noColor)',
    ({ theme, noColor }) => {
      const texts = TONES.map((tone) => drawn({ tone, theme, noColor }));

      expect(new Set(texts).size).toBe(TONES.length);
    },
  );

  it('draws the mark of a tone before its text', () => {
    expect(drawn({ tone: 'danger', theme: 'default', noColor: true })).toBe('✗ same words');
    expect(drawn({ tone: 'neutral', theme: 'default', noColor: true })).toBe('same words');
  });

  it('draws what terminalBlock made of hostile text, lone surrogates included', () => {
    const text = renderToString(
      <ViewEnvironment columns={40} palette={createPalette(THEMES.default)} noColor>
        <ViewText text={terminalBlock('a\u001bb \uD800 c\u202Ed')} />
      </ViewEnvironment>,
      { columns: 40 },
    );

    expect(text).toBe('a\\u001bb \uFFFD c\\u202ed');
  });
});
