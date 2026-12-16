// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../app.component.js';
import { STATUS_TEXT } from '../shell.constants.js';
import type { ServerStatus } from '../shell.types.js';

// React's `act` asks the environment to say it is one.
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.restoreAllMocks();
});

async function show(status: Promise<ServerStatus>) {
  const loadStatus = vi.fn(() => status);

  await act(async () => {
    root.render(<App loadStatus={loadStatus} />);
    await status;
  });

  return loadStatus;
}

describe('the page', () => {
  it('says it is connecting until the server has answered, then shows its version', async () => {
    let answer: (status: ServerStatus) => void = () => undefined;
    const pending = new Promise<ServerStatus>((resolve) => {
      answer = resolve;
    });

    act(() => root.render(<App loadStatus={() => pending} />));

    expect(container.textContent).toContain(STATUS_TEXT.loading);

    await act(async () => {
      answer({ kind: 'ready', serverVersion: '1.2.3', protocolVersion: '0.4.5' });
      await pending;
    });

    expect(container.querySelector('h1')?.textContent).toBe('Sheavly');
    expect(container.textContent).toContain('Sheavly server 1.2.3 (protocol 0.4.5)');
    expect(container.textContent).not.toContain(STATUS_TEXT.loading);
  });

  it('asks for the status once', async () => {
    const loadStatus = await show(
      Promise.resolve({ kind: 'ready', serverVersion: '1.2.3', protocolVersion: '0.4.5' }),
    );

    expect(loadStatus).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['link-used', STATUS_TEXT.linkUsed],
    ['no-session', STATUS_TEXT.noSession],
    ['unreachable', STATUS_TEXT.unreachable],
  ] as const)('shows what to do when the state is %s, as an alert', async (kind, text) => {
    await show(Promise.resolve({ kind }));

    expect(container.querySelector('[role="alert"]')?.textContent).toBe(text);
  });

  it('draws a version that looks like markup as text, never as elements', async () => {
    const markup = '<img src=x onerror=alert(1)><script>alert(1)</script>';

    await show(Promise.resolve({ kind: 'ready', serverVersion: markup, protocolVersion: markup }));

    expect(container.textContent).toContain(markup);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelectorAll('*').length).toBe(3);
  });

  it('touches no web storage and sets no cookie', async () => {
    const reads = vi.spyOn(Storage.prototype, 'getItem');
    const writes = vi.spyOn(Storage.prototype, 'setItem');

    await show(
      Promise.resolve({ kind: 'ready', serverVersion: '1.2.3', protocolVersion: '0.4.5' }),
    );

    expect(reads).not.toHaveBeenCalled();
    expect(writes).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
    expect(window.sessionStorage.length).toBe(0);
    expect(document.cookie).toBe('');
  });
});
