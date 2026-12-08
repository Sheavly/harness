import { closesFence, openingFence } from './fence-lines.utils.js';
import type { CodeFenceDrawing } from './markdown.types.js';
import { startsWithMarkableRow } from './paragraph-block.utils.js';

/** A code fence being read: what closes it, how far its lines were indented, how it is drawn. */
type OpenFence = { marker: string; indent: number; info: string; drawing: CodeFenceDrawing };

/** A fence interrupted by other output, which the next text of the reply continues. */
type PausedFence = Omit<OpenFence, 'drawing'>;

/**
 * Turns a reply written in pieces into rendered Markdown, one block at a time. A block (a
 * paragraph, a list, a table) is rendered once it is complete, because a later line can change
 * how the lines above it look: a table's column widths, a list's items. Until then its raw text
 * is `pending`, for a screen to show in its live area. What `push` and `flush` return is finished
 * lines, each ended with a newline except the last line of a `flush`, which keeps its newline
 * only if the text had one.
 *
 * A block ends at a blank line; an opening fence ends the paragraph before it. Blank lines
 * between blocks are kept, so spacing reads as it was written. A fenced code block is the
 * exception: it never waits, since no later line changes how an earlier line of code looks, so
 * a block of hundreds of lines appears as it arrives, line by line.
 */
export class MarkdownStream {
  readonly #render: (markdown: string) => string[];
  readonly #drawFence: (info: string) => CodeFenceDrawing;
  #block: string[] = [];
  #fence: OpenFence | undefined;
  #paused: PausedFence | undefined;
  /**
   * The unfinished line, grown with `+=`: V8 keeps that as a rope, so a piece costs its own length
   * and reading `pending` after every piece never joins the line again.
   */
  #partial = '';
  readonly #mark: string | undefined;
  /** Whether the next line of prose starts the reply, or its continuation after an interruption. */
  #markNext = true;

  /**
   * `render` turns one complete block of Markdown into lines, at the screen's width (less the
   * marker's when there is one). `drawFence` starts the drawing of a code block, given the text
   * after its opening marker. `mark`, when given, is what starts the first line of prose of a
   * reply, and of its continuation after `pause`, followed by a space; a code fence's lines, a
   * table, list, quote, heading or rule never get it, and no other line is indented.
   */
  constructor(params: {
    render: (markdown: string) => string[];
    drawFence: (info: string) => CodeFenceDrawing;
    mark?: string;
  }) {
    this.#render = params.render;
    this.#drawFence = params.drawFence;
    this.#mark = params.mark;
  }

  /**
   * The raw text of what is being written and isn't drawn yet: a block, or, inside a fence, only
   * the line being written (every finished line of code is already drawn).
   */
  get pending(): string {
    if (this.#partial === '') return this.#block.join('\n');
    if (this.#block.length === 0) return this.#partial;

    // Concatenated, not joined with the line in an array: the line can be a megabyte long.
    return `${this.#block.join('\n')}\n${this.#partial}`;
  }

  /**
   * Adds `text`; returns the lines of the blocks it completed, ready to print. Text with no
   * newline only costs its own length: a line of any length is not read again per piece.
   */
  push(text: string): string {
    const resumed = text === '' ? '' : this.#resumeFence();

    if (!text.includes('\n')) {
      this.#partial += text;

      return resumed;
    }

    const pieces = (this.#partial + text).replaceAll('\r\n', '\n').split('\n');

    this.#partial = pieces.pop() ?? '';

    return resumed + pieces.map((line) => this.#accept(line)).join('');
  }

  /**
   * Like `flush`, for output that interrupts the reply (a tool call): a code block open now is
   * drawn closed, but the reply's next text continues it as code instead of as a paragraph.
   */
  pause(): string {
    const fence = this.#fence;
    // Another pause before the reply goes on must not forget the fence the first one saved.
    const alreadyPaused = this.#paused;
    const rendered = this.flush();

    this.#paused = fence
      ? { marker: fence.marker, indent: fence.indent, info: fence.info }
      : alreadyPaused;

    return rendered;
  }

  /** Reopens the fence a pause closed, so text after it is drawn as the code it is. */
  #resumeFence(): string {
    const paused = this.#paused;

    if (paused === undefined) return '';
    this.#paused = undefined;

    const drawing = this.#drawFence(paused.info);

    this.#fence = { ...paused, drawing };

    return asText(drawing.open());
  }

  /**
   * Ends what is being written, complete or not, and returns it drawn; a code block still open
   * is closed.
   */
  flush(): string {
    const endedLine = this.#partial === '' && (this.#block.length > 0 || this.#fence !== undefined);
    const rendered = this.#fence === undefined ? this.#flushBlock() : this.#flushFence(this.#fence);

    this.#block = [];
    this.#fence = undefined;
    this.#paused = undefined;
    this.#partial = '';
    // Whatever comes next is a new reply, or the reply carrying on after something else.
    this.#markNext = true;

    if (rendered.length === 0) return '';

    return endedLine ? `${rendered.join('\n')}\n` : rendered.join('\n');
  }

  #flushBlock(): string[] {
    const lines = this.#partial === '' ? this.#block : [...this.#block, this.#partial];

    return lines.length === 0 ? [] : this.#marked(lines);
  }

  /**
   * The rendered `source` block, with the marker on its first row that shows something when one is
   * due and the block opens with a paragraph. A table, list, quote, heading, rule or code is never
   * marked, since its first row would sit apart from its other rows: the marker waits for the
   * next paragraph, and a reply with none has no marker.
   */
  #marked(source: string[]): string[] {
    const lines = this.#render(source.join('\n'));
    const first = lines.findIndex((line) => line !== '');

    if (this.#mark === undefined || !this.#markNext || first === -1) return lines;
    if (!startsWithMarkableRow(source)) return lines;
    this.#markNext = false;

    return lines.map((line, index) => (index === first ? `${this.#mark} ${line}` : line));
  }

  #flushFence(fence: OpenFence): string[] {
    const unfinished =
      this.#partial === '' ? [] : fence.drawing.line(dedent({ line: this.#partial, fence }));

    return [...unfinished, ...fence.drawing.close()];
  }

  #accept(line: string): string {
    if (this.#fence !== undefined) return this.#acceptInFence({ line, fence: this.#fence });

    if (line.trim() === '') return this.#endBlock() + '\n';

    const opening = openingFence(line);

    if (opening === undefined) {
      this.#block.push(line);

      return '';
    }

    const interrupted = this.#endBlock();
    const drawing = this.#drawFence(opening.info);

    this.#fence = { marker: opening.marker, indent: opening.indent, info: opening.info, drawing };

    return interrupted + asText(drawing.open());
  }

  /** Inside a fence every line, blank ones too, belongs to the code until the fence closes. */
  #acceptInFence(params: { line: string; fence: OpenFence }): string {
    const { line, fence } = params;

    if (!closesFence({ line, marker: fence.marker })) {
      return asText(fence.drawing.line(dedent({ line, fence })));
    }

    this.#fence = undefined;

    return asText(fence.drawing.close());
  }

  #endBlock(): string {
    if (this.#block.length === 0) return '';

    const lines = this.#marked(this.#block);

    this.#block = [];

    return asText(lines);
  }
}

const asText = (lines: string[]): string => lines.map((line) => `${line}\n`).join('');

/** The code of a line, without the indent its fence had (as much of it as the line has). */
function dedent(params: { line: string; fence: OpenFence }): string {
  const { line, fence } = params;
  const spaces = /^ */.exec(line)?.[0].length ?? 0;

  return line.slice(Math.min(spaces, fence.indent));
}
