import { stripVTControlCharacters } from 'node:util';
import { onTestFinished, vi } from 'vitest';
import { TuiMainScreen } from '@earendil-works/pi-tui';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { fakeViewsWatcher } from '../../testing/views-watcher.fake.js';
import { ChatScreen } from '../chat-screen.service.js';
import { createClassicView } from '../classic-view.helper.js';
import { followViews } from '../follow-views.helper.js';
import type { StatusInfo } from '../tui.types.js';

/** The editor's own markers for the cursor and the focus (`ESC _ pi:… BEL`): not characters. */
const EDITOR_MARKERS = new RegExp(
  `${String.fromCharCode(27)}_pi:[^${String.fromCharCode(7)}]*${String.fromCharCode(7)}`,
  'g',
);

/**
 * Test-only: the classic chat screen on a fake terminal, following the views of a hand-driven
 * watcher the way the chat does (`followViews`), with the notices it says kept in `notices`.
 * Needs fake timers in the test. `lines(width)` is what the screen draws at `width` columns (the
 * terminal's by default), styling kept; `statusRow` the status line alone, as the reader sees it.
 * `bare` leaves the views out: a screen that follows none.
 */
export async function classicViewsWorld(
  params: {
    columns?: number;
    rows?: number;
    status?: Partial<StatusInfo>;
    bare?: boolean;
    unsupported?: boolean;
    /** Where the output of the nodes the views' logs bind comes from; none follows nothing. */
    sources?: SourcePort;
  } = {},
) {
  const { columns = 80, rows = 24 } = params;
  let width = columns;
  const terminal = fakeTerminal(columns, rows);

  Object.defineProperty(terminal, 'columns', { get: () => width });

  const tui = new TuiMainScreen(terminal);
  const view = createClassicView({ tui, commands: ChatScreen.commands, cwd: process.cwd() });
  const status: StatusInfo = {
    state: 'ready',
    model: 'Fast',
    mode: 'ask',
    tasks: 0,
    ...params.status,
  };
  // The user does nothing here: the screen only draws what the views say.
  const idle = { onStop: () => 'idle' as const, onExpand: () => '' };
  const screen = new ChatScreen({
    ...idle,
    onSubmit: vi.fn(),
    onAnswer: vi.fn(),
    onQuit: vi.fn(),
    view,
    status,
    commands: ChatScreen.commands,
    cwd: process.cwd(),
  });
  const notices: string[] = [];
  const watcher = fakeViewsWatcher(params.unsupported ? { unsupported: true } : {});
  const footer = params.bare
    ? undefined
    : followViews({
        watch: watcher.watch,
        view,
        write: screen.write,
        notice: (text) => {
          notices.push(text);
          screen.notice(text);
        },
        ...(params.sources && { sources: params.sources }),
      });

  screen.start();
  onTestFinished(() => screen.stop());
  await vi.advanceTimersByTimeAsync(0);

  const lines = (at?: number) => tui.render(at ?? width);

  return {
    ...watcher,
    screen,
    view,
    footer,
    notices,
    lines,
    /** The screen as text, the cursor marker and the styling removed, a row per line. */
    text: (at?: number) =>
      lines(at)
        .map((line) => stripVTControlCharacters(line.replace(EDITOR_MARKERS, '')).trimEnd())
        .join('\n'),
    /** The line of the status as text: the last one that starts with the state's icon. */
    statusRow: (at?: number) =>
      lines(at ?? width)
        .map((line) => stripVTControlCharacters(line.replace(EDITOR_MARKERS, '')).trimEnd())
        .findLast((line) => line.startsWith('●')) ?? '',
    /** Moves the fake timers, so the footer draws and writes what it owes. */
    advance: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    /** The terminal becomes `next` columns wide. */
    resizeTo: (next: number) => {
      width = next;
    },
  };
}
