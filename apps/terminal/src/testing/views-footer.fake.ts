import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { createElement } from 'react';
import { renderToString } from 'ink';
import { vi } from 'vitest';
import type { ViewFeedEvent } from '@sheavly/ui-runtime/runtime/runtime.types';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
} from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { ReactScreen } from '../react-screen/react-screen.component.js';
import { ReactView } from '../react-screen/react-view.service.js';
import type { DrawViews } from '../react-screen/react-screen.types.js';
import { ViewsFooter } from '../react-screen/views-footer.service.js';
import { ChatScreen } from '../tui/chat-screen.service.js';
import { fakeTerminal } from './terminal.fake.js';

/** A text view's root: the one component a test patches by its id. */
export const textRoot = (content: string) => ({ type: 'text', id: 't', content });

/** A progress view's root, as an extension's build bar puts it. */
export const barRoot = (value: number) => ({
  type: 'stack',
  id: 'root',
  children: [
    { type: 'text', id: 'label', content: 'Building' },
    { type: 'progress', id: 'bar', state: 'running', value },
  ],
});

/**
 * Test-only: a chat screen (a `ReactView` and the `ChatScreen` over it) whose footer follows a
 * hand-driven views feed on a clock the test moves. Needs `vi.useFakeTimers()` in the test, which
 * `advance` moves with the clock. `footer()` is the screen's rows without its history, `history()`
 * what was written to the scrollback, both with their styling removed.
 */
export function viewsWorld(
  params: {
    columns?: number;
    rows?: number;
    /** What the feed delivers the moment it is subscribed to: a screen that joins a running channel. */
    initial?: ViewFeedEvent[];
    /** One channel for several screens: whatever it emits reaches each of them. */
    channel?: ReturnType<typeof fakeViewFeed>;
    /** How the footer draws a view: a test counts the draws, or makes one throw. */
    draw?: DrawViews;
    /** Told the first time a view cannot be drawn. */
    onDrawFailure?: (error: unknown) => void;
  } = {},
) {
  const { columns = 80, rows = 24, initial } = params;
  const driver = params.channel ?? fakeViewFeed(initial ? { deliverOnSubscribe: initial } : {});
  let width = columns;
  const terminal = fakeTerminal(columns, rows);

  Object.defineProperty(terminal, 'columns', { get: () => width });

  const stdout = Object.assign(new PassThrough(), { isTTY: false, columns, rows });
  const status = { state: 'ready' as const, model: 'Fast', mode: 'ask' as const, tasks: 0 };
  const view = new ReactView({
    terminal,
    stdout,
    status,
    commands: ChatScreen.commands,
    cwd: process.cwd(),
  });
  const screen = new ChatScreen({
    view,
    status,
    commands: ChatScreen.commands,
    cwd: process.cwd(),
    onSubmit: vi.fn(),
    onStop: () => 'idle',
    onAnswer: vi.fn(),
    onQuit: vi.fn(),
    onExpand: () => '',
  });
  let clock = 1_000;
  let redraws = 0;
  const footer = new ViewsFooter({
    feed: driver.feed,
    now: () => clock,
    columns: () => view.columns,
    palette: view.palette,
    noColor: () => view.plain,
    write: screen.write,
    redraw: () => {
      redraws += 1;
    },
    ...(params.draw && { draw: params.draw }),
    ...(params.onDrawFailure && { onDrawFailure: params.onDrawFailure }),
  });
  let position = initial ? 100 : 0;
  const next = () => (position += 1);

  view.setViews(footer);

  return {
    view,
    screen,
    footer,
    feed: driver,
    redraws: () => redraws,
    /** Moves the test's clock and the fake timers together. */
    advance: (ms: number) => {
      clock += ms;
      vi.advanceTimersByTime(ms);
    },
    put: (params: { root: unknown; key?: string; rev?: number; extra?: Record<string, unknown> }) =>
      driver.emit(
        entryEvent(
          putEntry({
            ...params,
            rev: params.rev ?? 1,
            position: next(),
            order: next(),
          }),
        ),
      ),
    patch: (params: { ops: unknown[]; rev: number; key?: string }) =>
      driver.emit(entryEvent(patchEntry({ ...params, position: next() }))),
    remove: (key = 'main') => driver.emit(entryEvent(removedEntry({ key, position: next() }))),
    /**
     * The terminal becomes `next` columns wide, and the view, which draws on a resize, fits the
     * footer to it (`ReactView` does that before it builds a frame). `rows()` alone changes nothing.
     */
    resizeTo: (next: number) => {
      width = next;
      footer.fit({ columns: next });
    },
    /** The footer as Ink draws it, styling included. */
    footerRaw: () => renderToString(createElement(ReactScreen, { ...view.snapshot, history: [] })),
    footerText: () =>
      stripVTControlCharacters(
        renderToString(createElement(ReactScreen, { ...view.snapshot, history: [] })),
      ),
    historyRaw: () => view.snapshot.history.map((line) => line.text),
    history: () => view.snapshot.history.map((line) => stripVTControlCharacters(line.text)),
  };
}

/** The operations that make the text view `t` say `content`. */
export const sayOps = (content: string) => [{ op: 'replace', id: 't', with: textRoot(content) }];

/** The operations that set the build bar of `barRoot` to `value`. */
export const barOps = (value: number) => [
  { op: 'replace', id: 'bar', with: { type: 'progress', id: 'bar', state: 'running', value } },
];
