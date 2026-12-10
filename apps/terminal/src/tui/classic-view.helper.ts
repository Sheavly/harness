import { Container, Spacer, Text, truncateToWidth } from '@earendil-works/pi-tui';
import type { Component, TUI } from '@earendil-works/pi-tui';
import { shellMarkSequence } from '../marks/marks.utils.js';
import type { ViewsHost, ViewsSource } from '../react-screen/react-screen.types.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { ChatView, EditorOptions } from './chat-view.types.js';
import { createChatEditor } from './editor.helper.js';
import { statusText } from './status-segments.utils.js';
import type { StatusInfo } from './tui.types.js';

/**
 * The original main-screen renderer, kept as an explicit fallback. It draws the live views
 * (`setViews`) as a component of its own, between the reply and the approval, and their segments
 * in the status line. Both are fitted at each render to the width it is given, because pi-tui
 * throws on a line wider than the terminal and calls for a render itself when the terminal resizes.
 */
export function createClassicView(params: EditorOptions & { tui: TUI }): ChatView & ViewsHost {
  const { tui, palette = defaultPalette } = params;
  const history = new Container();
  const live = new Text('', 0, 0);
  const approval = new Text('', 0, 0);
  const queue = new Text('', 0, 0);
  const status = new Text('', 0, 0);
  const editor = createChatEditor(params);
  let source: ViewsSource | undefined;
  let info: StatusInfo | undefined;
  // Fits the views to the width before either of the two below asks them for rows or segments.
  // `fit` may call `redraw`, which is `requestRender`: pi-tui defers it, so a render may ask.
  const views: Component = {
    render: (width) => {
      source?.fit({ columns: width });

      return fitRows({ rows: source?.rows({ columns: width, rows: tui.terminal.rows }), width });
    },
    invalidate: () => undefined,
  };
  const statusLine: Component = {
    render: (width) => {
      if (info) {
        status.setText(
          statusText({ info, palette, columns: width, views: source?.status({ columns: width }) }),
        );
      }

      return status.render(width);
    },
    invalidate: () => status.invalidate(),
  };

  for (const child of [history, live, views, approval, queue, statusLine, editor]) {
    tui.addChild(child);
  }

  return {
    editor,
    palette,
    setViews: (next) => {
      source = next;
    },
    get columns() {
      return tui.terminal.columns;
    },
    start: () => tui.start(),
    stop: () => tui.stop(),
    addInputListener: (listener) => void tui.addInputListener(listener),
    requestRender: () => tui.requestRender(),
    print: (line, mark) => {
      if (mark === undefined && line.trim() === '') {
        history.addChild(new Spacer(1));

        return;
      }

      history.addChild(new Text(`${mark ? shellMarkSequence(mark) : ''}${line}`, 0, 0));
    },
    setLive: (text) => live.setText(text),
    setApproval: (text) => approval.setText(text),
    setQueue: (text) => queue.setText(text),
    setStatus: (next) => {
      info = next;
    },
  };
}

/** `rows` each cut to `width` cells, styling kept: a row wider than the terminal makes pi-tui throw. */
function fitRows(params: { rows: string[] | undefined; width: number }): string[] {
  return (params.rows ?? []).map((row) => truncateToWidth(row, params.width, ''));
}
