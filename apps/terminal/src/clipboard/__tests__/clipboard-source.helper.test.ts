import { describe, expect, it, vi } from 'vitest';
import type { NativeClipboard } from '@earendil-works/pi-tui';
import { clipboardSource } from '../clipboard-source.helper.js';

const helper: NativeClipboard = {
  getText: () => Promise.resolve(null),
  getImage: () => Promise.resolve(null),
};

describe('clipboardSource', () => {
  it('is the helper when there is one', () => {
    expect(clipboardSource({ platform: 'darwin', env: {}, load: () => helper })).toEqual({
      clipboard: helper,
    });
    expect(
      clipboardSource({ platform: 'linux', env: { DISPLAY: ':0' }, load: () => helper }),
    ).toEqual({ clipboard: helper });
  });

  it('says on Linux without a display that tmux often loses it, and how to give it back, without loading anything', () => {
    const load = vi.fn(() => helper);
    const source = clipboardSource({ platform: 'linux', env: {}, load });

    expect(source).toEqual({
      reason: expect.stringContaining('tmux set-environment DISPLAY') as string,
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('says there is no support for a platform the library has no helper for', () => {
    expect(clipboardSource({ platform: 'freebsd', env: {}, load: () => undefined })).toEqual({
      reason: expect.stringMatching(/no clipboard support for freebsd/u) as string,
    });
  });

  it('does not ask for a display on macOS or Windows', () => {
    expect(clipboardSource({ platform: 'win32', env: {}, load: () => helper })).toEqual({
      clipboard: helper,
    });
  });
});
