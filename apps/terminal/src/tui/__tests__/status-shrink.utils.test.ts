import { visibleWidth } from '@earendil-works/pi-tui';
import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { ALLOW_ALL_SHORT } from '../status.constants.js';
import { fitStatus, statusSegments, statusText } from '../status-segments.utils.js';
import type { StatusInfo } from '../tui.types.js';

const busy: StatusInfo = {
  state: 'working',
  model: '日本語のモデル名-with-a-long-name',
  modelEffort: 'high',
  workingBranch: 'feature/a-very-long-branch-name-that-goes-on-and-on',
  mode: 'ask',
  tasks: 1,
  agents: 1,
  tools: [{ id: callIdSchema.parse('c1'), description: 'Run the tests', startedAt: 8000 }],
  context: { used: 142_500, window: 300_000 },
};
const work = { elapsedSeconds: 41, at: 20_000 };
const WIDTHS = Array.from({ length: 120 }, (_, index) => index + 1);

function line(params: { info: StatusInfo; columns: number }) {
  const all = statusSegments({ info: params.info, icon: '⠹', work });
  const { segments, marker } = fitStatus({ segments: all, columns: params.columns });
  const text = segments.map(({ parts }) => parts.map((part) => part.text).join('')).join(' · ');

  return { text: `${text}${marker}`, marker };
}

describe('fitStatus at every width from 1 to 120', () => {
  it.each([
    ['allow all', { ...busy, mode: 'allow_all' }],
    ['ask', busy],
    ['read-only', { ...busy, mode: 'read-only' }],
  ] satisfies [string, StatusInfo][])(
    'never exceeds the width, never throws, and ends with … when it shrank (%s)',
    (_mode, info) => {
      for (const columns of WIDTHS) {
        const { text, marker } = line({ info, columns });

        expect(visibleWidth(text), `width ${columns}`).toBeLessThanOrEqual(columns);
        if (marker !== '') expect(text.endsWith('…'), `width ${columns}`).toBe(true);
      }
    },
  );

  it('keeps allow all, or its short form, whenever the width can hold it', () => {
    const info: StatusInfo = { ...busy, mode: 'allow_all' };

    for (const columns of WIDTHS) {
      const { text } = line({ info, columns });

      if (columns >= visibleWidth(`${ALLOW_ALL_SHORT} …`)) {
        expect(text, `width ${columns}`).toMatch(new RegExp(`allow all|${ALLOW_ALL_SHORT}`));
      }

      if (columns >= visibleWidth('allow all …') && columns < 60) {
        expect(text, `width ${columns}`).toContain('allow all');
      }
    }
  });

  it('shortens the state word, then the mode, and says so with … at every step', () => {
    const info: StatusInfo = { ...busy, mode: 'allow_all' };

    expect(line({ info, columns: 30 }).text).toBe('⠹ working · mode: allow all …');
    expect(line({ info, columns: 21 }).text).toBe('⠹ · mode: allow all …');
    expect(line({ info, columns: 7 }).text).toBe(`${ALLOW_ALL_SHORT} …`);
    expect(line({ info, columns: 3 }).text).toBe('AL…');
    expect(line({ info, columns: 1 }).text).toBe('…');
  });

  it.each([
    ['working', busy],
    ['ready', { ...busy, state: 'ready', tools: [] }],
  ] satisfies [string, StatusInfo][])(
    'shows allow all, whole or as ALL!, from 4 columns up and not below it (%s)',
    (_state, base) => {
      const info: StatusInfo = { ...base, mode: 'allow_all' };
      const shown = WIDTHS.filter((columns) => /allow all|ALL!/.test(line({ info, columns }).text));

      // `ALL!` is 4 columns wide: the marker after it is left out when it does not fit.
      expect(shown).toEqual(WIDTHS.filter((columns) => columns >= visibleWidth(ALLOW_ALL_SHORT)));
      expect(line({ info, columns: 4 }).text).toBe('ALL!');
      expect(line({ info, columns: 5 }).text).toBe('ALL!');
    },
  );

  it('drops only whole segments for another mode while the state word fits', () => {
    for (const columns of WIDTHS.filter((width) => width >= 12)) {
      const { text } = line({ info: busy, columns });

      expect(text, `width ${columns}`).toContain('⠹ working');
    }
  });

  it('draws the same line in the classic status text, in no more than the width', () => {
    for (const columns of WIDTHS) {
      const drawn = stripVTControlCharacters(
        statusText({ info: { ...busy, mode: 'allow_all' }, columns }),
      );

      expect(visibleWidth(drawn), `width ${columns}`).toBeLessThanOrEqual(columns);
    }
  });
});
