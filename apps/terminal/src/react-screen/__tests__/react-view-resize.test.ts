import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { ChatScreen } from '../../tui/chat-screen.service.js';
import { ReactView } from '../react-view.service.js';

/** A started view on a TTY `columns` wide that can be resized, and everything it writes. */
function openResizable(columns: number) {
  let width = columns;
  const terminal = fakeTerminal(columns, 24);

  Object.defineProperty(terminal, 'columns', { get: () => width });

  const stdout = Object.assign(new PassThrough(), { isTTY: true, columns, rows: 24 });
  const written: string[] = [];

  stdout.setEncoding('utf8');
  stdout.on('data', (chunk: string) => written.push(chunk));

  const view = new ReactView({
    terminal,
    stdout,
    status: { state: 'ready', model: 'Fast', mode: 'ask', tasks: 0 },
    commands: ChatScreen.commands,
    cwd: process.cwd(),
    reducedMotion: true,
  });

  view.start();

  return {
    view,
    stdout,
    written,
    resizeTo: (next: number) => {
      width = next;
      stdout.columns = next;
      stdout.emit('resize');
    },
  };
}

/** What a view started `from` columns wide writes in the moment after the terminal becomes `to`. */
async function writtenAfterResize(params: { from: number; to: number }): Promise<string[]> {
  const { view, written, resizeTo } = openResizable(params.from);

  try {
    await vi.waitFor(() => expect(written.join('')).toContain('ready'));

    const before = written.length;

    resizeTo(params.to);
    await new Promise((resolve) => setTimeout(resolve, 150));

    return written.slice(before);
  } finally {
    view.stop();
  }
}

describe('ReactView when the terminal narrows', () => {
  beforeEach(() => vi.stubEnv('SHEAVLY_RESIZE_RESCUE', '1'));
  afterEach(() => vi.unstubAllEnvs());

  it('registers no resize listener of its own where the rescue is off', () => {
    vi.stubEnv('SHEAVLY_RESIZE_RESCUE', '0');

    const off = openResizable(80);
    const withoutRescue = off.stdout.listenerCount('resize');

    off.view.stop();
    vi.stubEnv('SHEAVLY_RESIZE_RESCUE', '1');

    const on = openResizable(80);
    const withRescue = on.stdout.listenerCount('resize');

    on.view.stop();
    expect(withRescue).toBe(withoutRescue + 1);
  });

  it('writes nothing of its own when narrowed with the rescue off', async () => {
    vi.stubEnv('SHEAVLY_RESIZE_RESCUE', '0');

    expect(await writtenAfterResize({ from: 80, to: 50 })).not.toContain('\u001b[1A');
  });

  it('moves the caret over the rows the terminal reflowed, before Ink erases the footer', async () => {
    vi.stubEnv('SHEAVLY_RESIZE_RESCUE', '1');

    // At 50 columns the 80-wide rule above the input wraps into two rows: one more than Ink counts.
    expect((await writtenAfterResize({ from: 80, to: 50 }))[0]).toBe('\u001b[1A');
  });

  it('writes nothing of its own when the terminal widens', async () => {
    expect(await writtenAfterResize({ from: 50, to: 80 })).not.toContain('\u001b[1A');
  });

  it('stops listening for a resize once it is stopped', async () => {
    const { view, written, resizeTo } = openResizable(80);

    await vi.waitFor(() => expect(written.join('')).toContain('ready'));
    view.stop();

    const before = written.length;

    resizeTo(50);
    expect(written.length).toBe(before);
  });
});
