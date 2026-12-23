import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { ExtensionLive } from '@sheavly/extension/live/live.types';
import type { ExtensionUi } from '@sheavly/extension/ui/ui.types';
import { manifestOf } from './manifest.fake.js';

/** The streams `cameraExtension` declares unless a test says others. */
const CAMERA_STREAMS = ['camera.main', 'camera.side'];

/**
 * Test-only: a third-party extension that declares live streams and keeps its `context.live` for
 * the test to push frames through, as the code of a real extension would from a tool or a hook.
 */
export function cameraExtension(streams: string[] = CAMERA_STREAMS) {
  const held: { live?: ExtensionLive; ui?: ExtensionUi } = {};
  const extension = defineExtension({
    manifest: manifestOf({
      name: 'camera',
      ui: { streams, views: ['camera.board'], surfaces: ['transcript'] },
    }),
    activate: ({ live, ui }) => {
      held.live = live;
      held.ui = ui;

      return {};
    },
  });

  return {
    extension,
    live: (): ExtensionLive => {
      if (!held.live) throw new Error('camera has not activated');

      return held.live;
    },
    /** Its `context.ui`, to show a view that holds text: the stored record the frames are compared to. */
    ui: (): ExtensionUi => {
      if (!held.ui) throw new Error('camera has not activated');

      return held.ui;
    },
  };
}
