import { ui } from '../builders/builders.utils.js';
import type { NormaliseFixture } from '../normalise/normalise.types.js';
import { markdownFixtures } from './markdown-fixtures.fake.js';

const ESC = '\u001b';

/**
 * The fixed set of authored inputs whose `normaliseView` output is recorded per catalogue minor
 * (`normalise/__tests__/golden/`): every escape class, the line and run rules, wire lines, nesting,
 * and each way a refusal is reported. Adding a fixture changes the recorded output on purpose.
 */
export function normaliseFixtures(): NormaliseFixture[] {
  const log = (lines: { text: string; tone?: 'info' | 'danger'; at?: number }[], ansi?: 'sgr') =>
    ui.stack(ui.log({ lines, ...(ansi ? { ansi } : {}) }));

  return [
    {
      name: 'wire view unchanged',
      authored: ui.stack(
        ui.section(
          { title: 'Tests' },
          ui.text({ content: 'ok' }),
          ui.button({ id: 'go', label: 'Go', action: 'go' }),
        ),
      ),
    },
    {
      name: 'log: sgr kept as tones in sgr mode',
      authored: log([{ text: `${ESC}[1;31mfail${ESC}[0m ${ESC}[3mnote` }], 'sgr'),
    },
    {
      name: 'log: sgr removed by default',
      authored: log([{ text: `${ESC}[1;31mfail${ESC}[0m plain` }]),
    },
    {
      name: 'log: osc, csi, dcs and lone escapes removed',
      authored: log([
        { text: `a${ESC}]0;title\u0007b${ESC}]8;;http://x${ESC}\\c` },
        { text: `a${ESC}[2Jb${ESC}[?25lc${ESC}Pq#0${ESC}\\d${ESC}` },
      ]),
    },
    {
      name: 'log: controls, bidi and invisible characters removed',
      authored: log([
        { text: 'a\u0000b\u0007c\u009bd\u202ee\u2066f\u200bg\u00adh\u{e0041}i' },
        { text: 'keep\ttab\u200djoiner' },
      ]),
    },
    {
      name: 'log: carriage returns and newlines make lines',
      authored: log([
        { text: 'abc\rde' },
        { text: 'one\ntwo\n' },
        { text: 'a\r\nb\r\n' },
        { text: '' },
      ]),
    },
    {
      name: 'log: tone and time kept',
      authored: log([{ text: 'x', tone: 'danger', at: 1_700_000_000_000 }]),
    },
    {
      name: 'log: a line over 2000 characters splits into runs',
      authored: log([{ text: 'x'.repeat(2003) }]),
    },
    {
      name: 'log: runs past the cap are folded into the last',
      authored: log([{ text: `${ESC}[31ma${ESC}[32mb`.repeat(20) }], 'sgr'),
    },
    {
      name: 'log: a line that is already runs is cleaned run by run',
      authored: {
        type: 'stack',
        children: [
          {
            type: 'log',
            lines: [
              {
                text: [
                  { text: `a${ESC}[2Jb`, tone: 'info', strong: true },
                  { text: `${ESC}]0;x\u0007` },
                ],
              },
            ],
          },
        ],
      },
    },
    {
      name: 'logs nested in containers',
      authored: ui.stack(
        ui.section({ title: 'T' }, ui.list(ui.log({ lines: [{ text: `${ESC}[31mx` }] }))),
        ui.divider(),
      ),
    },
    {
      name: 'media: kept as the wire holds it',
      authored: ui.stack(
        ui.media({
          id: 'page',
          alt: 'Live view of Example',
          source: { kind: 'frames', stream: 'browser.page' },
          aspect: { w: 1280, h: 800 },
          poster: '11111111-1111-4111-8111-111111111111',
        }),
      ),
    },
    {
      name: 'refusal: a media component with no alt and a zero aspect is at its parts',
      authored: ui.stack({
        type: 'media',
        source: { kind: 'frames', stream: 'browser.page' },
        aspect: { w: 0, h: 800 },
      } as never),
    },
    {
      name: 'refusal: too many lines is at the log',
      authored: ui.stack(
        ui.divider(),
        ui.log({ lines: Array.from({ length: 501 }, () => ({ text: 'x' })) }),
      ),
    },
    {
      name: 'refusal: too big once normalised is at the root',
      authored: ui.stack(
        ui.log({ lines: Array.from({ length: 20 }, () => ({ text: 'y'.repeat(4000) })) }),
      ),
    },
    {
      name: 'refusal: an unknown component and a duplicate id',
      authored: ui.stack(ui.divider({ id: 'a' }), ui.divider({ id: 'a' }), {
        type: 'diff',
        change: { unified: '' },
      } as never),
    },
    {
      name: 'refusal: raw lines that are not lines',
      authored: {
        type: 'stack',
        children: [
          { type: 'log', lines: [{ text: 'a' }, { text: 5 }, { text: 'b', tone: 'pink' }, 'x'] },
        ],
      },
    },
    ...markdownFixtures(),
  ];
}
