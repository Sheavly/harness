import { wrapTextWithAnsi } from '@earendil-works/pi-tui';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { languageFor } from './code-languages.utils.js';
import { fenceRule } from './fence-rule.utils.js';
import { highlightLine } from './highlight-code.utils.js';
import { CODE_INDENT } from './markdown.constants.js';
import { createCodePaint } from './markdown-theme.utils.js';
import type { CodeFenceDrawing, CodePaint, HighlightState } from './markdown.types.js';

/**
 * One fenced code block drawn a line at a time, so a long block shows as it is written instead
 * of all at once when it ends. It looks like the library's own code block (a rule with the
 * language, a two-column indent, long lines wrapped, no fence lines), and a comment or string left
 * open by one line carries to the next.
 */
export class CodeFence implements CodeFenceDrawing {
  readonly #tag: string;
  readonly #screenWidth: number;
  readonly #width: number;
  readonly #language;
  readonly #plain: boolean;
  readonly #paint: CodePaint;
  readonly #rule: (text: string) => string;
  #state: HighlightState;

  /**
   * `info` is what follows the opening marker (`ts`, `json title="x"`); its first word is the
   * language. Coloured by `palette`, the default theme's if none.
   */
  constructor(params: { info: string; width: number; plain: boolean; palette?: Palette }) {
    const palette = params.palette ?? defaultPalette;

    this.#tag = params.info.trim().split(/\s+/)[0] ?? '';
    this.#screenWidth = params.width;
    this.#width = Math.max(1, params.width - CODE_INDENT.length);
    this.#plain = params.plain;
    this.#rule = params.plain ? (text) => text : palette.paint.text.secondary;
    this.#paint = createCodePaint(palette);
    this.#language = languageFor(this.#tag);
  }

  /** The rule with the language, where the raw opening fence would have been. */
  open(): string[] {
    return [this.#rule(fenceRule({ tag: this.#tag, width: this.#screenWidth }))];
  }

  /** The lines one line of code takes, indented; the line itself is wrapped when it is too long. */
  line(code: string): string[] {
    return wrapTextWithAnsi(this.#highlight(code), this.#width).map((part) =>
      `${CODE_INDENT}${part}`.trimEnd(),
    );
  }

  /** Nothing: the closing fence is not printed, the block ends where its indent does. */
  close(): string[] {
    return [];
  }

  #highlight(code: string): string {
    if (this.#plain || this.#language === undefined) return code;

    const painted = highlightLine({
      line: code,
      language: this.#language,
      state: this.#state,
      paint: this.#paint,
    });

    this.#state = painted.state;

    return painted.text;
  }
}
