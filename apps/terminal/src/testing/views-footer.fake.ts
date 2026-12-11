import { PassThrough } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';
import { createElement } from 'react';
import { renderToString } from 'ink';
import { afterEach, beforeEach, expect, vi } from 'vitest';
import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { OptionalSurface } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import type { ResolvedView, ViewFeedEvent } from '@sheavly/ui-runtime/runtime/runtime.types';
import {
  entryEvent,
  patchEntry,
  putEntry,
  removedEntry,
} from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { Activity } from '../react-screen/activity.component.js';
import { ReactScreen } from '../react-screen/react-screen.component.js';
import { ReactView } from '../react-screen/react-view.service.js';
import type { DrawViews } from '../react-screen/react-screen.types.js';
import { ViewsFooter } from '../react-screen/views-footer.service.js';
import { ChatScreen } from '../tui/chat-screen.service.js';
import type { StatusInfo } from '../tui/tui.types.js';
import { fakeTerminal } from './terminal.fake.js';

/** Test-only: fake timers for each test of the file that calls it, which `viewsWorld` needs. */
export function useFakeViewTimers(): void {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}

/** The world's status line (`statusRow`) as the reader sees it, at `columns` or the screen's width. */
export function statusLineOf(world: { statusRow: (columns?: number) => string }, columns?: number) {
  return stripVTControlCharacters(world.statusRow(columns));
}

/** The pieces of a status line the harness drew itself: all but the marker and the ones of views (`⬡ …`). */
function harnessPiecesOf(line: string): string[] {
  return line
    .replace(/ ?…$/, '')
    .split(' · ')
    .filter((piece) => !piece.startsWith('⬡'));
}

/**
 * Expects the status line of `world` at `columns` to hold the harness's own pieces exactly as the
 * line of `bare` (a world with no views) does: none dropped, shrunk or changed, whatever the views
 * said, and the model, the context and the mode in it whenever they are in the bare one.
 */
export function expectHarnessIntact(params: {
  world: { statusRow: (columns?: number) => string };
  bare: { statusRow: (columns?: number) => string };
  columns: number;
}): void {
  const { columns } = params;
  const shown = harnessPiecesOf(statusLineOf(params.world, columns));
  const expected = harnessPiecesOf(statusLineOf(params.bare, columns));

  expect(shown, `columns ${String(columns)}`).toEqual(expected);

  for (const [name, piece] of [
    ['model', 'Fast'],
    ['context', 'context ?'],
    ['mode', 'mode: ask'],
  ] as const) {
    expect(shown.includes(piece), `${name} at ${String(columns)}`).toBe(expected.includes(piece));
  }
}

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
    /** The title of the card of a node, for the label of an anchored view. */
    anchorTitle?: (node: NodeId) => string | undefined;
    /** What the status line says besides the defaults (a ready `Fast` in `ask` mode): a run that works. */
    status?: Partial<StatusInfo>;
    /** The optional surfaces the footer announces (the Ink chat's by default). */
    surfaces?: readonly OptionalSurface[];
    /** Picks the transcript views the footer's placer follows (all by default). */
    accept?: (views: readonly ResolvedView[]) => readonly ResolvedView[];
    /** Where the output of the nodes the views' logs bind comes from; none follows nothing. */
    sources?: SourcePort;
  } = {},
) {
  const { columns = 80, rows = 24, initial } = params;
  const driver = params.channel ?? fakeViewFeed(initial ? { deliverOnSubscribe: initial } : {});
  let width = columns;
  const terminal = fakeTerminal(columns, rows);

  Object.defineProperty(terminal, 'columns', { get: () => width });

  const stdout = Object.assign(new PassThrough(), { isTTY: false, columns, rows });
  const status: StatusInfo = {
    state: 'ready',
    model: 'Fast',
    mode: 'ask',
    tasks: 0,
    ...params.status,
  };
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
    ...(params.sources && { sources: params.sources }),
    ...(params.surfaces && { surfaces: params.surfaces }),
    ...(params.accept && { accept: params.accept }),
    ...(params.draw && { draw: params.draw }),
    ...(params.anchorTitle && { anchorTitle: params.anchorTitle }),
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
    /** `advance`, also letting what waits on a promise run (a followed source delivers through them). */
    advanceAsync: async (ms: number) => {
      clock += ms;
      await vi.advanceTimersByTimeAsync(ms);
    },
    put: (params: {
      root: unknown;
      key?: string;
      rev?: number;
      owner?: string;
      surface?: string;
      extra?: Record<string, unknown>;
    }) =>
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
    patch: (params: { ops: unknown[]; rev: number; key?: string; owner?: string }) =>
      driver.emit(entryEvent(patchEntry({ ...params, position: next() }))),
    remove: (key = 'main', owner?: string, reason?: string) =>
      driver.emit(
        entryEvent(
          removedEntry({
            key,
            position: next(),
            ...(owner && { owner }),
            ...(reason && { reason }),
          }),
        ),
      ),
    /**
     * The status line alone, as the screen draws it at `columns` (the screen's by default), styling
     * included: the state and the harness's segments, then the views' segments the footer gives it.
     */
    statusRow: (at?: number) => {
      const width = at ?? view.columns;

      return renderToString(
        createElement(Activity, {
          ...status,
          colors: view.palette.colors,
          columns: width,
          views: footer.status({ columns: width }),
        }),
        { columns: width },
      );
    },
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
