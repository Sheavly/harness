import { stripVTControlCharacters } from 'node:util';
import type { TurnOutcome } from '../chat/chat.types.js';
import type { ShellMark } from '../marks/marks.types.js';
import { CodeFence } from '../markdown/code-fence.service.js';
import { AGENT_MARK, AGENT_MARK_COLUMNS } from '../markdown/markdown.constants.js';
import { MarkdownStream } from '../markdown/markdown-stream.service.js';
import { renderMarkdown } from '../markdown/render-markdown.utils.js';
import { bold } from '../render/style.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { ReplySink } from '../render/render.types.js';
import type { SinkView } from './chat-view.types.js';
import { LineBuffer } from './line-buffer.service.js';
import { harnessRows } from './harness-rows.utils.js';
import { echoText } from './view.utils.js';

/** Who wrote a row: the agent's reply, or the harness (a step, a notice, a block). */
type RowKind = 'reply' | 'harness';

const isBlank = (row: string): boolean => stripVTControlCharacters(row).trim() === '';

/**
 * Where a conversation's text lands on a view: the conversation (the user's message, and the
 * agent's reply streamed as Markdown a block at a time, its first line marked, at column 0) and
 * what the harness says (the lines the `Renderer` writes, a notice of the screen's own and a
 * block the user asked for), moved in by `HARNESS_INDENT_COLUMNS`. The chat and a read-only
 * follower draw through the same one, so the same text is the same rows in both.
 *
 * It owns the blank row between a reply and the harness's rows, whichever comes first and across
 * the end of a run: exactly one (a reply that ends with a blank line, or the `Renderer`'s own gap,
 * is not doubled), and the one that ends a run's reply is printed when the turn ends, so the
 * status line under the transcript never sits directly under a reply.
 */
export class TranscriptSink {
  readonly #view: SinkView;
  readonly #lines = new LineBuffer();
  readonly #markdown: MarkdownStream;
  /** How the last turn ended, until the first row after it closes it for the terminal. */
  #ended: 'done' | 'failed' | undefined;
  /** Whether the last text the harness wrote stopped before the end of its line. */
  #harnessLineOpen = false;
  /** Who wrote the last row that shows something (a blank row has no writer), and of the open line. */
  #lastKind: RowKind | undefined;
  #tailKind: RowKind = 'harness';
  /** Whether the row printed last is blank. */
  #lastBlank = false;
  /** Whether the blank row printed last is the one that ends a reply, the next message's own. */
  #endBlank = false;

  constructor(view: SinkView) {
    this.#view = view;
    this.#markdown = new MarkdownStream({
      mark: bold(AGENT_MARK),
      render: (markdown) =>
        renderMarkdown({
          markdown,
          // Narrower by the marker, so its line is no wider than the screen; the rest stay at column 0.
          width: Math.max(view.columns - AGENT_MARK_COLUMNS, 1),
          plain: view.plain === true,
          palette: view.palette,
        }),
      drawFence: (info) =>
        new CodeFence({
          info,
          width: view.columns,
          plain: view.plain === true,
          palette: view.palette,
        }),
    });
  }

  /**
   * Where text for the conversation goes: the `Renderer`'s and the session's `write`. A reply in
   * progress is paused first, so what is written here comes after all of it; a code block it
   * interrupts is reopened by the reply's next text.
   */
  readonly write = (text: string): void => {
    // Paused, not ended: a code block this interrupts carries on after it.
    this.#show({ text: this.#markdown.pause(), kind: 'reply' });
    // What follows a reply's unfinished line starts a row of its own, unless it opens with the
    // line break that ends it (the `Renderer`'s gap does).
    if (!text.startsWith('\n')) this.#closeReplyLine();
    this.#show({ text: this.#indentedHarness(text), kind: 'harness' });
  };

  /**
   * Where the model's reply goes, drawn as Markdown a block at a time: the `Renderer`'s `reply`.
   * The block being written shows as plain text until it is complete.
   */
  readonly reply: ReplySink = {
    write: (text) => this.#show({ text: this.#markdown.push(text), kind: 'reply' }),
    end: () => this.#endReply(),
  };

  /** Shows a line the screen itself says (a notice), apart from the conversation's text. */
  notice(text: string): void {
    this.flush();
    const dim = this.#view.palette.paint.text.secondary(plainTerminalText(text));

    for (const row of this.#moveIn(dim).split('\n')) this.#printRow({ row, kind: 'harness' });
    this.#view.requestRender();
  }

  /**
   * Shows a message the user sent, set apart from the reply that follows it. The message is
   * marked as a prompt and the blank row under it as where the output starts, so a terminal can
   * jump between messages.
   */
  echo(text: string): void {
    this.flush();

    const rows = echoText({ text, palette: this.#view.palette }).split('\n');
    // The blank row that ends the last reply is the one that opens the message.
    const first = this.#endBlank ? 1 : 0;

    rows.forEach((row, index) => {
      if (index < first) return;
      if (index === 1) this.#print(row, 'prompt');
      else if (index === rows.length - 1) this.#print(row, 'output');
      else this.#print(row);
    });

    this.#lastKind = undefined;
    this.#view.requestRender();
  }

  /**
   * The message that was shown ended: a reply that ends it is closed with its blank row, which
   * carries the end for the terminal; otherwise the next row written closes it.
   */
  endTurn(outcome: TurnOutcome): void {
    // The reply's last row first, so the end does not land on it.
    this.#endReply();
    this.#closeReplyLine();
    this.#ended = outcome === 'completed' ? 'done' : 'failed';
    this.#closeReplyWithBlank();
  }

  /**
   * A run ended, whatever started it. A run the backend started itself (woken by a finished task)
   * closes no turn, so this is where its last reply gets its blank row; after `endTurn` it adds
   * nothing.
   */
  endRun(): void {
    this.#endReply();
    this.#closeReplyLine();
    this.#closeReplyWithBlank();
  }

  /** Prints the one blank row under a reply that is the last thing shown; nothing otherwise. */
  #closeReplyWithBlank(): void {
    if (this.#lastKind !== 'reply' || this.#lastBlank) return;

    this.#print('');
    this.#endBlank = true;
  }

  /** A block the user asked for (a diff), set apart from the text around it by blank lines. */
  block(text: string): void {
    this.flush();
    this.#printRow({ row: '', kind: 'harness' });

    for (const row of this.#moveIn(text).split('\n')) this.#printRow({ row, kind: 'harness' });
    this.#printRow({ row: '', kind: 'harness' });
    this.#view.requestRender();
  }

  /**
   * `text` moved in; the rest of a line an earlier write left open carries on where it was, so a
   * line written in pieces is indented once.
   */
  #indentedHarness(text: string): string {
    const open = this.#harnessLineOpen;
    const [head = '', ...rest] = text.split('\n');

    // A look paints a whole line, its newline inside the style: what follows the newline is only the
    // style's end, so the line is over.
    const visible = stripVTControlCharacters(text);

    if (visible !== '') this.#harnessLineOpen = !visible.endsWith('\n');
    if (!open) return this.#moveIn(text);

    return [head, ...rest.map((line) => this.#moveIn(line))].join('\n');
  }

  #moveIn(text: string): string {
    return harnessRows({ text, columns: this.#view.columns });
  }

  /** Ends the reply in progress and prints what the line buffer still holds. */
  flush(): void {
    this.#endReply();

    const tail = this.#lines.flush();

    if (tail !== undefined) this.#printRow({ row: tail, kind: this.#tailKind });
    this.#view.setLive('');
  }

  /** Ends the line a reply left open, if that is the one open, so what follows starts a row. */
  #closeReplyLine(): void {
    if (this.#lines.tail !== '' && this.#tailKind === 'reply') {
      this.#show({ text: '\n', kind: 'reply' });
    }
  }

  /**
   * Prints a row written by `kind`. Where the writer changes from the reply to the harness or back
   * there is one blank row between: one is added before the first row that shows something, and a
   * blank row that would be a second one is left out (a reply's own last blank line, the gap the
   * `Renderer` writes, the line break that ends a run). Blank rows within one writer stay as written.
   */
  #printRow(params: { row: string; kind: RowKind }): void {
    const { row, kind } = params;
    const changes = this.#lastKind !== undefined && this.#lastKind !== kind;

    if (isBlank(row)) {
      if (changes && this.#lastBlank) return;
    } else {
      if (changes && !this.#lastBlank) this.#print('');
      this.#lastKind = kind;
    }

    this.#print(row);
  }

  /**
   * Adds a row to the history. A turn that ended is closed (OSC 133 `D`) at the first row after
   * it, as a shell closes a command with its next prompt. A row with a mark of its own would
   * take that place, so one never comes first after a turn (`echo` starts with a blank row).
   */
  #print(line: string, mark?: ShellMark): void {
    const end = this.#ended;

    this.#ended = undefined;
    this.#endBlank = false;
    this.#lastBlank = isBlank(line);
    this.#view.print(line, mark ?? end);
  }

  /**
   * Prints the lines `text` (written by `kind`) finishes; the unfinished ones stay in the live
   * area. The line that was open is finished by whoever opened it, whatever finishes it.
   */
  #show(params: { text: string; kind: RowKind }): void {
    const { text, kind } = params;
    const continued = this.#lines.tail !== '';
    const finished = this.#lines.push(text);

    finished.forEach((row, index) => {
      this.#printRow({ row, kind: index === 0 && continued ? this.#tailKind : kind });
    });

    if (this.#lines.tail !== '' && (!continued || finished.length > 0)) this.#tailKind = kind;
    // The Renderer escapes a reply before it reaches `reply.write`, so the raw pending text is safe.
    this.#view.setLive(this.#lines.tail + this.#markdown.pending);
    this.#view.requestRender();
  }

  #endReply(): void {
    this.#show({ text: this.#markdown.flush(), kind: 'reply' });
  }
}
