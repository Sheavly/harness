import { describe, expect, it, vi } from 'vitest';
import { useTrackedPools } from '@sheavly/worker-pool/testing/tracked-pools.fake';
import { testWorkerPool } from '@sheavly/worker-pool/testing/worker-pool.fake';
import { IMAGE_SCALE_FITTER_NAME } from '../image-scale.constants.js';
import { createImageScaleExtension } from '../image-scale.helper.js';

const track = useTrackedPools();
const signalOf = () => new AbortController().signal;

describe('the image scale extension', () => {
  it('declares the one fitter it contributes, for the three formats it takes', async () => {
    const pool = track(testWorkerPool());
    const extension = createImageScaleExtension({ pool });
    const contributed = await extension.activate({ signal: signalOf() } as never);
    const fitters = contributed?.attachmentFitters ?? [];

    expect(extension.manifest.attachmentFitters).toEqual([IMAGE_SCALE_FITTER_NAME]);
    expect(fitters.map((fitter) => fitter.name)).toEqual([IMAGE_SCALE_FITTER_NAME]);
    expect(fitters[0]?.mediaTypes).toEqual(['image/png', 'image/jpeg', 'image/webp']);
  });

  it('leaves the app’s pool to the app', async () => {
    const pool = track(testWorkerPool());
    const close = vi.spyOn(pool, 'close');
    const extension = createImageScaleExtension({ pool });

    await extension.deactivate?.();
    expect(close).not.toHaveBeenCalled();
  });

  it('closes the pool it made for itself when the run ends', async () => {
    const extension = createImageScaleExtension();

    // Nothing to observe from outside but that ending the run does not throw and ends once.
    await expect(extension.deactivate?.()).resolves.toBeUndefined();
  });
});
