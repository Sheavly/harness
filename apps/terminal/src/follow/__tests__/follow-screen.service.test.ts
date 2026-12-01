import { PassThrough } from 'node:stream';
import { createElement } from 'react';
import { renderToString } from 'ink';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { ReadOnlyViewError } from '../../errors/view.errors.js';
import { ReactScreen } from '../../react-screen/react-screen.component.js';
import { ReactView } from '../../react-screen/react-view.service.js';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { FIRST_STATUS } from '../follow.constants.js';
import { FollowScreen } from '../follow-screen.service.js';

const CTRL_C = '\u0003';
const CTRL_D = '\u0004';

/** A read-only view on a fake terminal, and the screen that follows over it. */
function open() {
  const terminal = fakeTerminal();
  const view = new ReactView({
    readOnly: true,
    terminal,
    stdout: new PassThrough(),
    status: FIRST_STATUS,
  });
  const listeners = vi.spyOn(view, 'addInputListener');
  const screen = new FollowScreen({ view, status: FIRST_STATUS });

  screen.start();
  onTestFinished(() => screen.stop());

  let left = false;

  void screen.finished.then(() => (left = true));

  return {
    view,
    screen,
    listeners,
    left: () => left,
    type: async (data: string) => {
      terminal.type(data);
      await new Promise((resolve) => setTimeout(resolve, 10));
    },
  };
}

describe('a read-only ReactView', () => {
  it('builds no editor: its frame has no editor rows and asking for the editor is an error', () => {
    const { view } = open();

    expect(view.snapshot.editor).toEqual({ lines: [], cursor: undefined });
    expect(() => view.editor).toThrow(ReadOnlyViewError);
    expect(renderToString(createElement(ReactScreen, view.snapshot))).toContain('ready');
  });

  it('registers no input listener of its own: the follow screen’s one handler is the only one', () => {
    const { listeners } = open();

    expect(listeners).toHaveBeenCalledTimes(1);
  });
});

describe('FollowScreen', () => {
  it.each(['hello', '\r', '\u001b', '\u001b[A', '/exit\r', '1', '\u000f', 'q'])(
    'does nothing for the key %j: it does not leave and nothing is typed into a line',
    async (keys) => {
      const { type, left, view } = open();

      await type(keys);

      expect(left()).toBe(false);
      expect(view.snapshot.editor.lines).toEqual([]);
    },
  );

  it.each([
    ['Ctrl+C', CTRL_C],
    ['Ctrl+D', CTRL_D],
  ])('leaves on %s, and only the screen is told', async (_name, key) => {
    const { type, left } = open();

    await type(key);

    expect(left()).toBe(true);
  });

  it('stops the terminal it started, once, and does nothing when it never started', () => {
    const terminal = fakeTerminal();
    const view = new ReactView({
      readOnly: true,
      terminal,
      stdout: new PassThrough(),
      status: FIRST_STATUS,
    });
    const screen = new FollowScreen({ view, status: FIRST_STATUS });
    const stopped = vi.spyOn(terminal, 'stop');

    screen.stop();
    expect(stopped).not.toHaveBeenCalled();

    screen.start();
    screen.stop();
    screen.stop();
    expect(stopped).toHaveBeenCalledTimes(1);
    expect(terminal.stopped).toBe(true);
  });

  it('holds a draw failure from the start: it is not left unhandled, and `finished` fails with it', async () => {
    const view = new ReactView({
      readOnly: true,
      terminal: fakeTerminal(),
      stdout: new PassThrough(),
      status: FIRST_STATUS,
    });
    const failure = new Error('draw failed');

    vi.spyOn(view, 'finished', 'get').mockReturnValue(Promise.reject(failure));

    const screen = new FollowScreen({ view, status: FIRST_STATUS });

    screen.start();
    onTestFinished(() => screen.stop());
    // Nothing reads `finished` until the rejection has long been delivered.
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(screen.left).toBe(true);
    await expect(screen.finished).rejects.toBe(failure);
  });

  it('draws the status line it is told, in read-only mode', () => {
    const { screen, view } = open();

    screen.setStatus({ state: 'working', model: 'Fast' });

    expect(view.snapshot.status).toMatchObject({
      state: 'working',
      model: 'Fast',
      mode: 'read-only',
    });
  });
});
