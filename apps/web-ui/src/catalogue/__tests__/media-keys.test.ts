// @vitest-environment jsdom
import { act, cleanup, fireEvent } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { drawCaptured as captured, drawMedia, userClick } from '../../testing/draw-media.fake.js';
import { useObjectUrls } from '../../testing/use-object-urls.fake.js';

useObjectUrls();

afterEach(cleanup);

type Held = { key: string; code: string };

const SHIFT: Held = { key: 'Shift', code: 'ShiftLeft' };
const CONTROL: Held = { key: 'Control', code: 'ControlLeft' };
const ESCAPE = { key: 'Escape', code: 'Escape', keyCode: 27 };

const down = (stage: HTMLElement, key: Held) => fireEvent.keyDown(stage, key);
const up = (stage: HTMLElement, key: Held) => fireEvent.keyUp(stage, key);

/** What the extension was told of keys, as `down Shift` and `up Shift`, in order. */
async function keysTold(view: ReturnType<typeof drawMedia>): Promise<string[]> {
  await view.settle();

  return view
    .inputs()
    .flatMap((input) => (input.t === 'key' ? [`${input.phase} ${input.key}`] : []));
}

describe('a key held when the capture ends is let go of, so no key is left stuck down in the view', () => {
  it('sends the key up of what is still held before Escape gives the keyboard back, and never Escape', async () => {
    const { view, stage } = await captured();

    down(stage, SHIFT);
    down(stage, CONTROL);
    up(stage, CONTROL);
    down(stage, ESCAPE);

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(await keysTold(view)).toEqual(['down Shift', 'down Control', 'up Control', 'up Shift']);
    view.unmount();
  });

  it.each([
    ['the window loses focus', () => fireEvent.blur(window)],
    ['the page goes away', () => window.dispatchEvent(new Event('pagehide'))],
  ])('does the same when %s', async (_name, leave) => {
    const { view, stage } = await captured();

    down(stage, SHIFT);
    act(() => {
      leave();
    });

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(await keysTold(view)).toEqual(['down Shift', 'up Shift']);
    view.unmount();
  });

  it('does the same when the picture itself loses focus', async () => {
    const { view, stage } = await captured();

    down(stage, CONTROL);
    act(() => {
      stage.blur();
    });

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(await keysTold(view)).toEqual(['down Control', 'up Control']);
    view.unmount();
  });

  it('sends nothing extra when no key is held, and each key up once', async () => {
    const { view, stage } = await captured();

    down(stage, SHIFT);
    up(stage, SHIFT);
    act(() => {
      stage.blur();
    });

    expect(await keysTold(view)).toEqual(['down Shift', 'up Shift']);
    view.unmount();
  });

  it('does not carry what one capture held into the next', async () => {
    const { view, stage } = await captured();

    down(stage, SHIFT);
    down(stage, ESCAPE);
    await view.settle();
    view.calls().length = 0;
    userClick(stage);
    down(stage, ESCAPE);

    expect(await keysTold(view)).toEqual([]);
    view.unmount();
  });
});

describe('a held Enter does not capture the keyboard again after Escape', () => {
  it('refuses the repeat of a key down, which a button would click for, before and after the capture', async () => {
    const { view, stage } = await captured();
    const enter = { key: 'Enter', code: 'Enter', repeat: true };

    // While captured: the repeat of the Enter that began it is stopped and goes nowhere.
    expect(fireEvent.keyDown(stage, enter)).toBe(false);
    expect(await keysTold(view)).toEqual([]);

    down(stage, ESCAPE);
    expect(stage.getAttribute('aria-pressed')).toBe('false');

    // Released, with the Enter still held: its repeats are stopped before the click they would make.
    expect(fireEvent.keyDown(stage, enter)).toBe(false);
    expect(fireEvent.keyDown(stage, enter)).toBe(false);
    expect(stage.getAttribute('aria-pressed')).toBe('false');
    view.unmount();
  });

  it('lets a fresh press of Enter through, which is how the keyboard is captured', async () => {
    const view = drawMedia();

    await view.push(1);

    const stage = view.stage();

    expect(fireEvent.keyDown(stage, { key: 'Enter', code: 'Enter' })).toBe(true);
    expect(fireEvent.keyDown(stage, { key: 'Enter', code: 'Enter', repeat: false })).toBe(true);
    view.unmount();
  });

  it('forwards the repeat of a key this capture saw go down, and no repeat of one it did not', async () => {
    const { view, stage } = await captured();

    fireEvent.keyDown(stage, { key: 'a', code: 'KeyA' });
    fireEvent.keyDown(stage, { key: 'a', code: 'KeyA', repeat: true });
    fireEvent.keyDown(stage, { key: 'b', code: 'KeyB', repeat: true });
    fireEvent.keyDown(stage, { key: 'Enter', code: 'Enter', repeat: true });

    expect(await keysTold(view)).toEqual(['down a', 'down a']);
    view.unmount();
  });
});

describe('Escape always gives the keyboard back', () => {
  it.each([
    ['in the middle of a composition', { ...ESCAPE, isComposing: true }],
    [
      'as an input method reports it, by its code',
      { key: 'Process', code: 'Escape', keyCode: 229, isComposing: true },
    ],
    [
      'by its legacy key code alone',
      { key: 'Unidentified', code: '', keyCode: 27, isComposing: true },
    ],
    ['with a modifier held', { ...ESCAPE, shiftKey: true }],
  ])('releases %s, and is never forwarded', async (_name, init) => {
    const { view, stage } = await captured();

    fireEvent.keyDown(stage, init);

    expect(stage.getAttribute('aria-pressed')).toBe('false');
    expect(await keysTold(view)).toEqual([]);
    expect(JSON.stringify(view.inputs())).not.toMatch(/Escape|Process/u);
    view.unmount();
  });

  it('forwards no other key of a composition: it is not text typed into a picture', async () => {
    const { view, stage } = await captured();

    fireEvent.keyDown(stage, { key: 'Process', code: 'KeyA', keyCode: 229, isComposing: true });

    expect(stage.getAttribute('aria-pressed')).toBe('true');
    expect(await keysTold(view)).toEqual([]);
    view.unmount();
  });
});

describe('the capture is the first listener a key reaches', () => {
  it('is heard by no listener of the document or of a later window capture, only by one registered before it', async () => {
    const early = vi.fn();
    const onDocument = vi.fn();
    const later = vi.fn();

    window.addEventListener('keydown', early, true);
    document.addEventListener('keydown', onDocument, true);

    const { view, stage } = await captured();

    window.addEventListener('keydown', later, true);
    fireEvent.keyDown(stage, { key: 'a', code: 'KeyA' });

    expect(early).toHaveBeenCalledTimes(1);
    expect(onDocument).not.toHaveBeenCalled();
    expect(later).not.toHaveBeenCalled();
    window.removeEventListener('keydown', early, true);
    document.removeEventListener('keydown', onDocument, true);
    window.removeEventListener('keydown', later, true);
    view.unmount();
  });
});
