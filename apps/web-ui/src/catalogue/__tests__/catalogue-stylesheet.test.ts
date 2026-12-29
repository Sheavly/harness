import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { STACK_GAPS } from '@sheavly/protocol/view/component.constants';
import { TONES, WIDTH_CLASSES } from '@sheavly/protocol/view/view.constants';
import { contrastRatio, palettesOf } from '../../testing/stylesheet-palette.fake.js';

const css = readFileSync(new URL('../catalogue.css', import.meta.url), 'utf8');
const { light, dark } = palettesOf(css);

/** WCAG AA for normal text: the least a reader may be given. */
const AA = 4.5;

/** The CSS without its comments, which are prose and may say any word. */
const code = css.replace(/\/\*[\s\S]*?\*\//gu, '');

describe('what the stylesheet may contain, because the page loads nothing and runs nothing', () => {
  it.each([
    ['an import, which would load another file', /@import/iu],
    ['a url(), which would load an image, a font or a file', /url\s*\(/iu],
    ['a javascript: address', /javascript:/iu],
    ['an expression, which old browsers ran as script', /expression\s*\(/iu],
    ['a behavior or a binding, which load code', /(?<![\w-])behavior\s*:|-moz-binding\s*:/iu],
    ['an !important, which would let a rule win over every later one', /!important/iu],
    ['a font face, which would load a font', /@font-face/iu],
    ['a rule that takes the focus ring away', /outline\s*:\s*(?:none|0)\b/iu],
  ])('holds no %s', (_name, forbidden) => {
    expect(code).not.toMatch(forbidden);
  });

  it('selects by class, by attribute and by element only, never by an id', () => {
    const selectors = [...code.matchAll(/([^{}]+)\{/gu)]
      .map(([, selector]) => selector ?? '')
      .filter((selector) => !selector.trim().startsWith('@'));

    for (const selector of selectors) expect(selector).not.toMatch(/#[a-z]/iu);
  });

  it('gives every class a rule is written for the catalogue prefix', () => {
    const classes = [...code.matchAll(/\.([a-z][a-z0-9-]*)/gu)].map(([, name]) => name ?? '');

    expect(classes.length).toBeGreaterThan(0);
    for (const name of classes) expect(name).toMatch(/^sw-[a-z0-9-]+$/u);
  });
});

describe('the words the stylesheet is written for are the protocol’s, and no others', () => {
  const values = (attribute: string) =>
    new Set(
      [...code.matchAll(new RegExp(`\\[${attribute}='([a-z-]+)'\\]`, 'gu'))].map((m) => m[1]),
    );

  it('has a rule for each tone and for no word that is not one', () => {
    expect(values('data-tone')).toEqual(new Set(TONES));
  });

  it('has a rule for each gap of a stack and for no other', () => {
    expect(values('data-gap')).toEqual(new Set(STACK_GAPS));
  });

  it('has rules only for the width classes of the protocol', () => {
    for (const width of values('data-width')) expect(WIDTH_CLASSES).toContain(width);
  });
});

describe('a tone is readable in light, in dark and in forced colours', () => {
  it('sets every tone in the light palette and in the dark one', () => {
    expect(Object.keys(light.tones).sort()).toEqual([...TONES].sort());
    expect(Object.keys(dark.tones).sort()).toEqual([...TONES].sort());
  });

  it('hands the choice of colours back to the reader when forced colours are on', () => {
    const forced = css.slice(css.indexOf('@media (forced-colors: active)'));

    expect(forced).toContain('--tone-fg: CanvasText');
    expect(forced).toContain('--tone-bg: Canvas');
  });

  it.each([
    ['light', light],
    ['dark', dark],
  ])(
    'draws the text of every tone at %s with at least 4.5:1 on the page and on its tint',
    (_scheme, palette) => {
      const pageRatio = contrastRatio(palette.page);

      expect(pageRatio).toBeGreaterThanOrEqual(AA);

      for (const [tone, pair] of Object.entries(palette.tones)) {
        const onPage = contrastRatio({
          foreground: pair.foreground,
          background: palette.page.background,
        });
        const onTint = contrastRatio(pair);

        expect({ tone, onPage: onPage >= AA }).toEqual({ tone, onPage: true });
        expect({ tone, onTint: onTint >= AA }).toEqual({ tone, onTint: true });
      }
    },
  );

  it.each([
    ['light', light],
    ['dark', dark],
  ])(
    'draws secondary text and a link at %s with at least 4.5:1 on the page',
    (_scheme, palette) => {
      const onPage = (foreground: string) =>
        contrastRatio({ foreground, background: palette.page.background });

      expect({ muted: onPage(palette.muted) >= AA }).toEqual({ muted: true });
      expect({ focus: onPage(palette.focus) >= AA }).toEqual({ focus: true });
    },
  );

  it('measures contrast as WCAG does, black on white being 21 and a colour on itself 1', () => {
    expect(contrastRatio({ foreground: '#000000', background: '#ffffff' })).toBeCloseTo(21, 5);
    expect(contrastRatio({ foreground: '#777', background: '#777777' })).toBeCloseTo(1, 5);
  });
});

describe('a reader who asked for less motion, or for more focus, is given it', () => {
  it('stops transitions and animations when motion is reduced', () => {
    const reduced = css.slice(css.indexOf('@media (prefers-reduced-motion: reduce)'));

    expect(reduced).toMatch(/transition:\s*none/u);
    expect(reduced).toMatch(/animation:\s*none/u);
  });

  it('draws a visible ring around whatever takes the keyboard', () => {
    expect(code).toMatch(/:focus-visible\s*\{[^}]*outline:\s*2px solid/u);
  });
});

describe('an empty progress bar looks empty', () => {
  it('styles the track and the filled part apart, in the engines that draw them', () => {
    expect(code).toMatch(
      /\.sw-progress-bar::-webkit-progress-bar\s*\{[^}]*background:\s*var\(--tone-bg\)/u,
    );
    expect(code).toMatch(
      /\.sw-progress-bar::-webkit-progress-value\s*\{[^}]*background:\s*var\(--tone-border\)/u,
    );
    expect(code).toMatch(
      /\.sw-progress-bar::-moz-progress-bar\s*\{[^}]*background:\s*var\(--tone-border\)/u,
    );
  });
});
