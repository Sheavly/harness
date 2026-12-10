import { createElement } from 'react';
import { render, renderToString, type Instance } from 'ink';
import { stripTerminalSequences } from '@earendil-works/pi-tui';
import type { Editor, TuiInputListener } from '@earendil-works/pi-tui';
import { ReadOnlyViewError } from '../errors/view.errors.js';
import type { ChatView } from '../tui/chat-view.types.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import type { StatusInfo } from '../tui/tui.types.js';
import { createChatEditor } from '../tui/editor.helper.js';
import { restoringMarks } from '../marks/marks-stdout.helper.js';
import type { ShellMark } from '../marks/marks.types.js';
import { carryMark } from '../marks/marks.utils.js';
import { EditorHost } from './editor-host.service.js';
import { editorFrame, liveLayout, transcriptRows } from './layout.utils.js';
import { ReactScreen } from './react-screen.component.js';
import { reflowRescue, resizeRescueEnabled } from './reflow.utils.js';
import type {
  ReactScreenProps,
  ReactViewParams,
  TranscriptLine,
  ViewsSource,
} from './react-screen.types.js';

/** React/Ink owns output; pi supplies only the established editor and keyboard protocol. */
export class ReactView implements ChatView {
  readonly palette: Palette;
  readonly #editor: Editor | undefined;
  readonly #host: EditorHost;
  readonly #history: TranscriptLine[] = [];
  readonly #stdout: NodeJS.WritableStream;
  readonly #reducedMotion: boolean;
  #instance: Instance | undefined;
  /** The frame as last handed to Ink: what a resize has to erase, at the width it was drawn. */
  #drawn: ReactScreenProps | undefined;
  readonly #onResize = () => this.#eraseReflowedFooter();
  #live = '';
  #approval = '';
  #queue = '';
  #views: ViewsSource | undefined;
  #status: StatusInfo;

  /** A `readOnly` view builds no editor, so it has nothing to type in and no editor input. */
  constructor(params: ReactViewParams) {
    this.#stdout = restoringMarks(params.stdout ?? process.stdout);
    this.#status = params.status;
    this.#reducedMotion = params.reducedMotion ?? false;
    this.palette = params.palette ?? defaultPalette;
    this.#host = new EditorHost({ terminal: params.terminal, draw: () => this.#draw() });

    if (params.readOnly) return;

    this.#editor = createChatEditor({ ...params, tui: this.#host });
    this.#host.addChild(this.#editor);
  }

  /** The editor the user types in; a read-only view has none and throws `ReadOnlyViewError`. */
  get editor(): Editor {
    if (!this.#editor) throw new ReadOnlyViewError();

    return this.#editor;
  }

  /** Starts drawing; a second call while running does nothing, so no Ink instance is leaked. */
  start(): void {
    if (this.#instance) return;
    this.#host.start();
    // Registered before Ink's own listener, so it runs first: see `#eraseReflowedFooter`. Only
    // where the terminal reflows; elsewhere Ink alone handles a resize.
    if (resizeRescueEnabled(process.env)) this.#stdout.on('resize', this.#onResize);

    try {
      this.#drawn = this.snapshot;
      this.#instance = render(createElement(ReactScreen, this.#drawn), {
        stdout: this.#stdout,
        // The chat selects screen mode by TTY, not CI; Ink must keep its live footer drawing.
        interactive: 'isTTY' in this.#stdout && this.#stdout.isTTY === true,
        exitOnCtrlC: false,
        // All chat output is routed through the view; no global console patch is needed.
        patchConsole: false,
        incrementalRendering: true,
        alternateScreen: false,
        kittyKeyboard: { mode: 'disabled' },
      });
    } catch (caughtError) {
      this.#stdout.off('resize', this.#onResize);
      this.#host.stop();
      throw caughtError;
    }
  }

  stop(): void {
    this.#draw();
    this.#stdout.off('resize', this.#onResize);
    this.#instance?.unmount();
    this.#instance = undefined;
    this.#host.stop();
  }

  /** Resolves on renderer shutdown and rejects if a React component fails. Read after start. */
  get finished(): Promise<void> {
    return this.#instance?.waitUntilExit().then(() => undefined) ?? Promise.resolve();
  }

  addInputListener(listener: TuiInputListener): void {
    this.#host.addInputListener(listener);
  }

  requestRender(): void {
    this.#host.requestRender();
  }

  print(text: string, mark?: ShellMark): void {
    const rows = transcriptRows({
      text: this.#display(text),
      columns: this.#host.terminal.columns,
    });

    rows.forEach((row, index) => {
      // Only the first row of a wrapped line starts at the line's mark. Ink drops styling that
      // has no character after it, so a blank row gets a space to carry its mark.
      const marked = mark !== undefined && index === 0;
      const text = marked ? `${carryMark(mark)}${row || ' '}` : row;

      this.#history.push({ id: this.#history.length, text });
    });
  }

  setLive(text: string): void {
    this.#live = this.#display(text);
  }

  setApproval(text: string): void {
    this.#approval = this.#display(text);
  }

  setQueue(text: string): void {
    this.#queue = this.#display(text);
  }

  setStatus(info: StatusInfo): void {
    this.#status = info;
  }

  /** Sets where the live views' rows come from, asked at each draw; none draws no views. */
  setViews(source: ViewsSource | undefined): void {
    this.#views = source;
  }

  get columns(): number {
    return Math.max(1, this.#host.terminal.columns);
  }

  /** A clipped command or permission hint must never silently become an approval. */
  get canConfirm(): boolean {
    return liveLayout(this.snapshot).approvalFits;
  }

  /**
   * `NO_COLOR` set, even to an empty value: this repo treats it as set whenever it exists, while
   * no-color.org says it must be non-empty. Read each time, so a change shows.
   */
  get plain(): boolean {
    return process.env.NO_COLOR !== undefined;
  }

  #display(text: string): string {
    if (this.plain) return stripTerminalSequences(text);

    return text;
  }

  /** The source frame, before Ink commits history or positions the live region. */
  get snapshot(): ReactScreenProps {
    const { columns, rows } = this.#host.terminal;
    const editor = editorFrame(this.#editor?.render(Math.max(1, columns)) ?? []);

    return {
      // Static memoizes by array identity, so an appended frame needs a fresh array.
      history: this.#history.slice(),
      live: this.#live,
      ...(this.#views && {
        views: this.#views.rows({ columns: Math.max(1, columns), rows: Math.max(2, rows) }),
        viewStatus: this.#views.status({ columns: Math.max(1, columns) }),
      }),
      approval: this.#approval,
      queue: this.#queue,
      status: this.#status,
      colors: this.palette.colors,
      reducedMotion: this.#reducedMotion,
      noColor: this.plain,
      editor: { ...editor, lines: editor.lines.map((line) => this.#display(line)) },
      columns: Math.max(1, columns),
      rows: Math.max(2, rows),
    };
  }

  #draw(): void {
    // Before the frame is built: fitting the views to the width can change what they answer.
    this.#views?.fit({ columns: this.columns });
    this.#drawn = this.snapshot;
    this.#instance?.rerender(createElement(ReactScreen, this.#drawn));
  }

  /**
   * Ink erases the footer by the rows it drew, but a terminal that narrows reflows each row wider
   * than the new width into more rows, so the old footer would stay above the new one as copies.
   * This moves the cursor over the added rows before Ink erases (`reflowRescue`), then draws at
   * the new width so the next resize measures what is on screen. A widening needs nothing.
   */
  #eraseReflowedFooter(): void {
    const drawn = this.#drawn;
    const columns = this.columns;

    if (!drawn || columns >= drawn.columns) return;

    const footer = renderToString(createElement(ReactScreen, { ...drawn, history: [] }), {
      columns: drawn.columns,
    });
    const rescue = reflowRescue({
      rows: footer.split('\n'),
      columns,
      cursor: liveLayout(drawn).cursor,
    });

    if (rescue) this.#stdout.write(rescue);

    this.#draw();
  }
}
