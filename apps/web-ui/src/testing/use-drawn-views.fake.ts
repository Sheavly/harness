import { afterEach } from 'vitest';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { Mounted } from '@sheavly/ui-runtime/conformance/conformance.types';
import { drawView } from './draw-view.fake.js';

/**
 * Draws views for the tests of a file, and takes the latest one down after each test, so a test
 * never sees what the one before it drew. Call it once, at the top of the test file: it registers
 * the clean-up itself. The function it returns draws `root` as the one view of the transcript.
 */
export function useDrawnViews(): (root: unknown, widthClass?: WidthClass) => Mounted {
  let drawn: Mounted | undefined;

  afterEach(() => {
    drawn?.unmount();
    drawn = undefined;
  });

  return (root, widthClass) => {
    drawn = drawView({ root, ...(widthClass && { widthClass }) });

    return drawn;
  };
}
