import type { TurnOutcome } from '../chat/chat.types.js';
import type { ShellMark } from '../marks/marks.types.js';
import { CodeFence } from '../markdown/code-fence.service.js';
import { MarkdownStream } from '../markdown/markdown-stream.service.js';
import { renderMarkdown } from '../markdown/render-markdown.utils.js';
import { plainTerminalText } from '../render/terminal-text.utils.js';
import type { ReplySink } from '../render/render.types.js';
import type { SinkView } from './chat-view.types.js';
import { LineBuffer } from './line-buffer.service.js';
import { echoText } from './view.utils.js';

/**
 * Where a conversation's text lands on a view: the lines the `Renderer` writes, the reply it
 * streams as Markdown a block at a time, the message a user sent, a notice of the screen's own and
 * a block the user asked for. The chat and a read-only follower draw through the same one, so the
 * same text is the same rows in both.
 */
export class TranscriptSink {
  readonly #view: SinkView;
  readonly #lines = new LineBuffer();
  readonly #markdown: MarkdownStream;
  /** How the last turn ended, until the first row after it closes it for the terminal. */
  #ended: 'done' | 'failed' | undefined;

  constructor(view: SinkView) {
    this.#view = view;
    this.#markdown = new MarkdownStream({
      render: (markdown) =>
        renderMarkdown({
          markdown,
          width: view.columns,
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
    this.#show(this.#markdown.pause());
    this.#show(text);
  };

  /**
   * Where the model's reply goes, drawn as Markdown a block at a time: the `Renderer`'s `reply`.
   * The block being written shows as plain text until it is complete.
   */
  readonly reply: ReplySink = {
    write: (text) => this.#show(this.#markdown.push(text)),
    end: () => this.#endReply(),
  };

  /** Shows a line the screen itself says (a notice), apart from the conversation's text. */
  notice(text: string): void {
    this.flush();
    this.#print(this.#view.palette.paint.text.secondary(plainTerminalText(text)));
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

    rows.forEach((row, index) => {
      if (index === 1) this.#print(row, 'prompt');
      else if (index === rows.length - 1) this.#print(row, 'output');
      else this.#print(row);
    });

    this.#view.requestRender();
  }

  /** The message that was shown ended; the next row written closes it for the terminal. */
  endTurn(outcome: TurnOutcome): void {
    this.#ended = outcome === 'completed' ? 'done' : 'failed';
  }

  /** A block the user asked for (a diff), set apart from the text around it by blank lines. */
  block(text: string): void {
    this.flush();
    this.#print('');

    for (const line of text.split('\n')) this.#print(line);
    this.#print('');
    this.#view.requestRender();
  }

  /** Ends the reply in progress and prints what the line buffer still holds. */
  flush(): void {
    this.#endReply();

    const tail = this.#lines.flush();

    if (tail !== undefined) this.#print(tail);
    this.#view.setLive('');
  }

  /**
   * Adds a row to the history. A turn that ended is closed (OSC 133 `D`) at the first row after
   * it, as a shell closes a command with its next prompt. A row with a mark of its own would
   * take that place, so one never comes first after a turn (`echo` starts with a blank row).
   */
  #print(line: string, mark?: ShellMark): void {
    const end = this.#ended;

    this.#ended = undefined;
    this.#view.print(line, mark ?? end);
  }

  /** Prints the lines `text` finishes; the unfinished ones stay in the live area. */
  #show(text: string): void {
    for (const line of this.#lines.push(text)) this.#print(line);
    // The Renderer escapes a reply before it reaches `reply.write`, so the raw pending text is safe.
    this.#view.setLive(this.#lines.tail + this.#markdown.pending);
    this.#view.requestRender();
  }

  #endReply(): void {
    this.#show(this.#markdown.flush());
  }
}
