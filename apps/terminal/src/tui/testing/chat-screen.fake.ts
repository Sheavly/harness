import { PassThrough } from 'node:stream';
import { createElement } from 'react';
import { renderToString } from 'ink';
import { onTestFinished } from 'vitest';
import { stripTerminalSequences, TuiMainScreen } from '@earendil-works/pi-tui';
import { fakeTerminal } from '../../testing/terminal.fake.js';
import { ReactScreen } from '../../react-screen/react-screen.component.js';
import { ReactView } from '../../react-screen/react-view.service.js';
import type { Palette } from '../../theme/theme.types.js';
import { ChatScreen } from '../chat-screen.service.js';
import type { ApprovalAnswer } from '../tui.types.js';

/**
 * Test-only: a chat screen on a fake terminal, in the classic renderer or the React one, stopped
 * when the test ends. It records what it sent (`sent`), the approvals answered, the quits and
 * the stops; `running` sets what a Ctrl+C finds (`stopped`, `stopping`, `idle`); `type` is what the
 * terminal receives, and `text` what the screen shows, without styling.
 */
export function openScreen(params: { renderer: 'classic' | 'react'; palette?: Palette }) {
  const { renderer, palette } = params;
  const terminal = fakeTerminal();
  const tui = new TuiMainScreen(terminal);
  const sent: string[] = [];
  const answers: ApprovalAnswer[] = [];
  let quit = 0;
  let stopResult: 'stopped' | 'stopping' | 'idle' = 'idle';
  let stops = 0;
  const view =
    renderer === 'react'
      ? new ReactView({
          terminal,
          stdout: new PassThrough(),
          status: { state: 'ready', model: 'Fast', mode: 'ask', tasks: 0 },
          commands: ChatScreen.commands,
          cwd: process.cwd(),
          ...(palette && { palette }),
        })
      : undefined;
  const screen = new ChatScreen({
    ...(view ? { view } : { tui, ...(palette && { palette }) }),
    status: { state: 'ready', model: 'Fast', mode: 'ask', tasks: 0 },
    commands: ChatScreen.commands,
    cwd: process.cwd(),
    onSubmit: (line) => sent.push(line),
    onStop: () => {
      stops += 1;

      return stopResult;
    },
    onAnswer: (answer) => answers.push(answer),
    onQuit: () => (quit += 1),
    onExpand: () => 'a diff\nof two lines',
  });

  screen.start();
  onTestFinished(() => screen.stop());

  return {
    screen,
    view,
    terminal,
    sent,
    answers,
    quits: () => quit,
    stops: () => stops,
    running: (result: 'stopped' | 'stopping' | 'idle') => (stopResult = result),
    /** What the classic screen shows now, escape codes kept. */
    raw: () => tui.render(80).join('\n'),
    /** What the screen shows now, as text: the lines of every part, without styling. */
    text: () =>
      view
        ? stripTerminalSequences(renderToString(createElement(ReactScreen, view.snapshot)))
        : tui
            .render(80)
            .map((line) => stripTerminalSequences(line).trimEnd())
            .join('\n'),
    type: async (data: string) => {
      terminal.type(data);
      await new Promise((resolve) => setTimeout(resolve, 5));
    },
  };
}
