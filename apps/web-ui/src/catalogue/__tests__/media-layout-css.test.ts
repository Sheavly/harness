import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//gu, '');
const catalogue = strip(readFileSync(new URL('../catalogue.css', import.meta.url), 'utf8'));
const chat = strip(readFileSync(new URL('../../chat/chat.css', import.meta.url), 'utf8'));

/** The declarations of the first rule whose selector is exactly `selector`. */
function ruleOf(params: { css: string; selector: string }): string {
  const { css, selector } = params;
  const escaped = selector.replaceAll(/[.[\]()*+?^$|\\]/gu, String.raw`\$&`);
  const found = new RegExp(`(?:^|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`, 'u').exec(css);

  if (found?.[1] === undefined) throw new Error(`no rule for ${selector}`);

  return found[1];
}

describe('the captured keyboard is announced by a bar that is in view at any size and scroll position', () => {
  const bar = ruleOf({ css: catalogue, selector: ".sw-media-capture[data-state='captured']" });

  it('is fixed to the top of the window, across all of it', () => {
    expect(bar).toMatch(/position:\s*fixed/u);
    expect(bar).toMatch(/inset:\s*0 0 auto/u);
  });

  it('sits over everything else the page draws, and never takes more than half the window', () => {
    expect(bar).toMatch(/z-index:\s*2147483647/u);
    expect(bar).toMatch(/max-height:\s*50vh/u);
    expect(bar).toMatch(/overflow-y:\s*auto/u);
  });

  it('is drawn by border and by words, not by colour alone', () => {
    expect(bar).toMatch(/border-bottom:\s*4px solid/u);
  });

  it('is the only rule that moves anything of the page out of its flow', () => {
    const fixed = [...catalogue.matchAll(/([^{}]+)\{[^}]*position:\s*(fixed|absolute)/gu)].map(
      ([, selector]) => selector?.trim(),
    );

    expect(fixed.filter((selector) => selector?.includes('sw-media'))).toEqual([
      ".sw-media-capture[data-state='captured']",
    ]);
  });
});

describe('the picture scales to the room there is', () => {
  it('is no wider than its box and no taller than the height it may have, in the proportions it declared', () => {
    const stage = ruleOf({ css: catalogue, selector: '.sw-media-stage' });

    expect(stage).toMatch(
      /width:\s*min\(100%,\s*calc\(var\(--sw-media-max-height\)\s*\*\s*var\(--sw-media-ratio\)\)\)/u,
    );
    expect(ruleOf({ css: catalogue, selector: '.sw-media' })).toMatch(
      /--sw-media-max-height:\s*50vh/u,
    );
  });

  it('has a ratio for each aspect word the page draws, and the stage is exactly the picture', () => {
    for (const word of ['wide', 'standard', 'square', 'tall']) {
      expect(
        ruleOf({ css: catalogue, selector: `.sw-media-stage[data-aspect='${word}']` }),
      ).toMatch(/--sw-media-ratio:\s*[\d.]+/u);
    }

    expect(ruleOf({ css: catalogue, selector: '.sw-media-picture' })).toMatch(/width:\s*100%/u);
  });

  it('gives a panel folded under the chat that holds a live view room for it', () => {
    expect(ruleOf({ css: chat, selector: '.sw-panels:has(.sw-media)' })).toMatch(
      /max-height:\s*70%/u,
    );
    expect(
      ruleOf({ css: chat, selector: ".sw-conversation[data-width='wide'] .sw-panels" }),
    ).toMatch(/max-height:\s*none/u);
  });
});
