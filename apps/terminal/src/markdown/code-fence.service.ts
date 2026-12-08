import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { languageFor } from './code-languages.utils.js';
import { fenceRow } from './code-gutter.utils.js';
import { fenceRule } from './fence-rule.utils.js';
import { HIGHLIGHT_BLOCK_MAX, HIGHLIGHT_LINE_MAX } from './highlight.constants.js';
import { escapeCodeLine, highlightLine } from './highlight-code.utils.js';
import { FENCE_GAP } from './markdown.constants.js';
import { createCodePaint } from './markdown-theme.utils.js';
import type { CodeFenceDrawing, CodePaint, HighlightState } from './markdown.types.js';

/**
 * One fenced code block drawn a line at a time, so a long block shows as it is written instead
 * of all at once when it ends. A rule with the language opens it; each line of code is
 * indented by two plain spaces and is cut with `…` at the screen's width, never wrapped; there is no
 * closing fence or rule, the gutter ends where the code does. Lines are not numbered, and none
 * is held back: each is drawn as soon as it is complete. A comment or string left open by one
 * line carries to the next. Every line is escaped, whatever its language; the colour codes the
 * highlighter adds are the only escapes.
 */
export class CodeFence implements CodeFenceDrawing {
  readonly #tag: string;
  readonly #width: number;
  readonly #language;
  readonly #plain: boolean;
  readonly #paint: CodePaint;
  readonly #dim: (text: string) => string;
  #state: HighlightState;
  /** Characters of code read so far, to stop reading for colour at `HIGHLIGHT_BLOCK_MAX`. */
  #read = 0;

  /**
   * `info` is what follows the opening marker (`ts`, `json title="x"`); its first word is the
   * language. Coloured by `palette`, the default theme's if none.
   */
  constructor(params: { info: string; width: number; plain: boolean; palette?: Palette }) {
    const palette = params.palette ?? defaultPalette;

    this.#tag = params.info.trim().split(/\s+/)[0] ?? '';
    this.#width = params.width;
    this.#plain = params.plain;
    this.#dim = params.plain ? (text) => text : palette.paint.text.secondary;
    this.#paint = createCodePaint(palette);
    this.#language = languageFor(this.#tag);
  }

  /** The rule with the language, where the raw opening fence would have been. */
  open(): string[] {
    return [this.#dim(fenceRule({ tag: this.#tag, width: this.#width }))];
  }

  /** The one row a line of code takes, drawn the moment the line is complete. */
  line(code: string): string[] {
    return [fenceRow({ gutter: FENCE_GAP, code: this.#paintLine(code), width: this.#width })];
  }

  /** Nothing: there is no closing rule, and no line is held back. */
  close(): string[] {
    return [];
  }

  #paintLine(code: string): string {
    // A row is cut to the screen's width anyway; this only keeps a one-megabyte line from being measured.
    const kept = code.slice(0, HIGHLIGHT_LINE_MAX);

    this.#read += code.length;

    if (this.#plain || this.#language === undefined || this.#read > HIGHLIGHT_BLOCK_MAX) {
      return escapeCodeLine(kept);
    }

    const painted = highlightLine({
      line: kept,
      language: this.#language,
      state: this.#state,
      paint: this.#paint,
    });

    this.#state = painted.state;

    return painted.text;
  }
}
