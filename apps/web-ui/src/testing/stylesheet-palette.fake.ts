import type { SchemeColours, TonePair } from './stylesheet-palette.types.js';

const DARK_MEDIA = '@media (prefers-color-scheme: dark)';
const TONE_RULE = /\[data-tone='([a-z]+)'\]\s*\{([^}]*)\}/gu;
const ROOT_RULE = /:root\s*\{([^}]*)\}/u;

/** What a custom property is set to in a block of declarations, or nothing. */
function valueOf(params: { block: string; property: string }): string | undefined {
  const pattern = new RegExp(`${params.property}:\\s*([^;]+);`, 'u');

  return pattern.exec(params.block)?.[1]?.trim();
}

/** The text of the `@media (prefers-color-scheme: dark)` block, braces matched, and what comes before it. */
function schemes(css: string): { light: string; dark: string } {
  const start = css.indexOf(DARK_MEDIA);
  const open = css.indexOf('{', start);
  let depth = 0;
  let end = open;

  for (let at = open; at < css.length; at += 1) {
    if (css[at] === '{') depth += 1;

    if (css[at] === '}') {
      depth -= 1;

      if (depth === 0) {
        end = at;
        break;
      }
    }
  }

  return { light: css.slice(0, start), dark: css.slice(open + 1, end) };
}

function paletteOf(section: string): SchemeColours {
  const root = ROOT_RULE.exec(section)?.[1] ?? '';
  const tones: Record<string, TonePair> = {};

  for (const [, name, block] of section.matchAll(TONE_RULE)) {
    const foreground = valueOf({ block: block ?? '', property: '--tone-fg' });
    const background = valueOf({ block: block ?? '', property: '--tone-bg' });

    if (name !== undefined && foreground !== undefined && background !== undefined) {
      tones[name] = { foreground, background };
    }
  }

  return {
    page: {
      foreground: valueOf({ block: root, property: '--sw-page-fg' }) ?? '',
      background: valueOf({ block: root, property: '--sw-page-bg' }) ?? '',
    },
    tones,
    muted: valueOf({ block: root, property: '--sw-muted' }) ?? '',
    focus: valueOf({ block: root, property: '--sw-focus' }) ?? '',
  };
}

/** The light palette and the dark one, as the stylesheet sets them. */
export function palettesOf(css: string): { light: SchemeColours; dark: SchemeColours } {
  const { light, dark } = schemes(css);

  return { light: paletteOf(light), dark: paletteOf(dark) };
}

/** The relative luminance of a `#rgb` or `#rrggbb` colour (WCAG 2.x). */
function luminance(hex: string): number {
  const digits = hex.replace('#', '');
  const full =
    digits.length === 3
      ? Array.from(digits)
          .map((one) => one + one)
          .join('')
      : digits;
  const [red = 0, green = 0, blue = 0] = [0, 2, 4].map((at) => {
    const channel = Number.parseInt(full.slice(at, at + 2), 16) / 255;

    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });

  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** The contrast ratio of two hex colours, from 1 (the same) to 21 (black on white). */
export function contrastRatio(params: { foreground: string; background: string }): number {
  const [lighter = 0, darker = 0] = [
    luminance(params.foreground),
    luminance(params.background),
  ].sort((left, right) => right - left);

  return (lighter + 0.05) / (darker + 0.05);
}
