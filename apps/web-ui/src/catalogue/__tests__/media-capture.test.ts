// @vitest-environment jsdom
import { act, cleanup, fireEvent, screen } from '@testing-library/react';
import { userEvent } from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CAMERA_ACTION } from '../../testing/draw-media.constants.js';
import { drawCaptured as captured, drawMedia, userClick } from '../../testing/draw-media.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';

useObjectUrls();

const MODS = { shift: false, ctrl: false, alt: false, meta: false };
/** What the app's own handlers would hear of a key: a bubble listener on the window. */
const appHears = vi.fn<(event: KeyboardEvent) => void>();

beforeEach(() => {
  window.addEventListener('keydown', appHears);
  window.addEventListener('keyup', appHears);
});

afterEach(() => {
  window.removeEventListener('keydown', appHears);
  window.removeEventListener('keyup', appHears);
  appHears.mockClear();
  cleanup();
});

describe('the keyboard is captured only by the user’s own click or Enter, and says so loudly', () => {
  it('is not captured by a click a script made, and nothing typed goes anywhere', async () => {
    const view = drawMedia();
    const stage = view.stage();

    await view.push(1);
    await userEvent.click(stage);
    await userEvent.keyboard('abc');
    await view.settle();

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(/Press Enter or click to type into this view/u)).toBeTruthy();
    expect(view.inputs().filter((input) => input.t === 'key')).toEqual([]);
    expect(appHears).toHaveBeenCalled();
    view.unmount();
  });

  it('is captured by the user’s click: an indicator names who gets the typing, and the picture is marked', async () => {
    const { view, stage } = await captured();

    expect(stage.getAttribute('data-captured')).toBe('true');
    expect(document.activeElement).toBe(stage);

    const indicator = document.querySelector('.sw-media-capture');

    expect(indicator?.getAttribute('data-state')).toBe('captured');
    expect(indicator?.textContent).toContain('Keyboard captured');
    expect(indicator?.textContent).toContain('Typing goes to extension camera');
    expect(indicator?.textContent).toContain('Press Escape to release');
    expect(indicator?.getAttribute('role')).toBe('status');
    view.unmount();
  });

  it('forwards the keys typed while captured, in order with their modifiers, and the app hears none of them', async () => {
    const { view } = await captured();

    appHears.mockClear();
    await userEvent.keyboard('a{Shift>}B{/Shift}{Enter}');
    await view.settle();

    const keys = view.inputs().filter((input) => input.t === 'key');

    expect(keys.map((key) => `${key.phase}:${key.key}`)).toEqual([
      'down:a',
      'up:a',
      'down:Shift',
      'down:B',
      'up:B',
      'up:Shift',
      'down:Enter',
      'up:Enter',
    ]);
    expect(keys[3]).toMatchObject({ key: 'B', mods: { ...MODS, shift: true } });
    expect(appHears).not.toHaveBeenCalled();
    view.unmount();
  });

  it('goes to the view’s own action, as the extension that owns the view, and to nothing else', async () => {
    const { view } = await captured();

    await userEvent.keyboard('x');
    await view.settle();

    expect(view.calls()).toHaveLength(1);
    expect(view.calls()[0]).toMatchObject({
      by: 'extension',
      extension: 'camera',
      action: CAMERA_ACTION,
      body: { component: 'page' },
    });
    view.unmount();
  });

  it('releases on Escape, which is never forwarded, and the app hears keys again', async () => {
    const { view, stage } = await captured();

    await userEvent.keyboard('a');
    await userEvent.keyboard('{Escape}');
    await userEvent.keyboard('b');
    await view.settle();

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(JSON.stringify(view.inputs())).not.toMatch(/Escape/u);
    expect(view.inputs().filter((input) => input.t === 'key' && input.key === 'b')).toEqual([]);
    expect(
      appHears.mock.calls.some(([event]) => event.type === 'keydown' && event.key === 'b'),
    ).toBe(true);
    expect(document.querySelector('.sw-media-capture')?.getAttribute('data-state')).toBe(
      'released',
    );
    view.unmount();
  });

  it('releases when the picture loses focus, the window loses focus or the tab is hidden', async () => {
    for (const leave of [
      () => {
        fireEvent.blur(document.activeElement ?? document.body);
      },
      () => {
        window.dispatchEvent(new Event('blur'));
      },
      () => {
        Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
        Reflect.deleteProperty(document, 'visibilityState');
      },
    ]) {
      const { view, stage } = await captured();

      act(leave);

      expect(stage.getAttribute('aria-pressed')).toBe('false');
      view.unmount();
      cleanup();
    }
  });

  it('releases when the component goes, and the app is whole again: no key listener is left on the document', async () => {
    const { view } = await captured();

    view.unmount();
    appHears.mockClear();
    await userEvent.keyboard('z');

    expect(appHears).toHaveBeenCalled();
  });

  it('notices an approval that arrives while captured: the indicator turns into an alert that says so', async () => {
    const { view } = await captured();

    expect(screen.queryByRole('alert')).toBeNull();
    act(() => {
      view.waiting(1);
    });

    const alert = screen.getByRole('alert');

    expect(alert.textContent).toContain('An approval is waiting for your answer');
    expect(alert.textContent).toContain('Press Escape to release the keyboard first');
    expect(alert.getAttribute('data-tone')).toBe('danger');
    view.unmount();
  });
});

describe('pointer, wheel and paste are the runtime’s to take, placed as fractions of the picture', () => {
  it('forwards a pointer down, a move and an up without any capture, and keeps the moves to the last', async () => {
    const view = drawMedia();

    await view.push(1);

    const stage = view.stage();

    fireEvent.pointerDown(stage, {
      clientX: 100,
      clientY: 50,
      button: 0,
      buttons: 1,
      pointerId: 1,
    });
    fireEvent.pointerMove(stage, { clientX: 120, clientY: 50, buttons: 1, pointerId: 1 });
    fireEvent.pointerMove(stage, { clientX: 150, clientY: 25, buttons: 1, pointerId: 1 });
    fireEvent.pointerUp(stage, { clientX: 150, clientY: 25, button: 0, buttons: 0, pointerId: 1 });
    await view.settle();

    expect(view.inputs()).toEqual([
      { t: 'pointer', phase: 'down', x: 0.5, y: 0.5, button: 0, mods: MODS },
      { t: 'pointer', phase: 'move', x: 0.75, y: 0.25, button: 0, mods: MODS },
      { t: 'pointer', phase: 'up', x: 0.75, y: 0.25, button: 0, mods: MODS },
    ]);
    view.unmount();
  });

  it('forwards the wheel in pixels and keeps the page from scrolling under it', async () => {
    const view = drawMedia();

    await view.push(1);

    const stage = view.stage();
    const wheel = new WheelEvent('wheel', {
      clientX: 20,
      clientY: 10,
      deltaY: 3,
      deltaMode: 1,
      bubbles: true,
      cancelable: true,
    });

    act(() => {
      stage.dispatchEvent(wheel);
    });
    await view.settle();

    expect(wheel.defaultPrevented).toBe(true);
    expect(view.inputs()).toEqual([{ t: 'wheel', x: 0.1, y: 0.1, dx: 0, dy: 48, mods: MODS }]);
    view.unmount();
  });

  it('lets a pointer that leaves with a button held let it go at the edge, so no button stays down', async () => {
    const view = drawMedia();

    await view.push(1);

    const stage = view.stage();

    fireEvent.pointerDown(stage, { clientX: 10, clientY: 10, button: 0, buttons: 1, pointerId: 1 });
    fireEvent.pointerLeave(stage, { clientX: 260, clientY: 10, buttons: 1, pointerId: 1 });
    await view.settle();

    expect(view.inputs().map((input) => (input.t === 'pointer' ? input.phase : input.t))).toEqual([
      'down',
      'up',
    ]);
    expect(view.inputs()[1]).toMatchObject({ x: 1 });
    view.unmount();
  });

  it('forwards a paste as text only while captured, with line ends the wire accepts', async () => {
    const view = drawMedia();

    await view.push(1);

    const stage = view.stage();
    const paste = () => fireEvent.paste(stage, { clipboardData: { getData: () => 'one\r\ntwo' } });

    paste();
    await view.settle();
    expect(view.inputs()).toEqual([]);

    userClick(stage);
    paste();
    await view.settle();
    expect(view.inputs()).toEqual([{ t: 'text', text: 'one\ntwo' }]);
    view.unmount();
  });
});

describe('what the view did not offer, or cannot receive, is never sent', () => {
  it('cannot be captured when the view offers no keyboard, and says what goes without it', async () => {
    const view = drawMedia({
      media: { input: { action: { name: 'page-input' }, events: ['pointer'] } },
    });

    await view.push(1);

    const stage = view.stage();

    userClick(stage);
    await userEvent.keyboard('a');
    await view.settle();

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByText(/Pointer and scroll are sent to this view/u)).toBeTruthy();
    expect(view.inputs().filter((input) => input.t === 'key')).toEqual([]);
    view.unmount();
  });

  it('sends nothing when the page has no action to send to', async () => {
    const view = drawMedia({ withActions: false });

    await view.push(1);

    const stage = view.stage();

    fireEvent.pointerDown(stage, { clientX: 10, clientY: 10, button: 0, buttons: 1, pointerId: 1 });
    userClick(stage);
    await userEvent.keyboard('a');
    await view.settle();

    expect(view.calls()).toEqual([]);
    expect(stage.getAttribute('aria-pressed')).toBe('false');
    view.unmount();
  });
});
