import type { ImageLoader } from '../images/images.types.js';
import type { LoaderCall } from './testing.types.js';

/**
 * A loader a test drives by hand: it answers nothing until the test says so, so a test can answer
 * at once, late (after the image went away), in the wrong order, or never. Each call it got is in
 * `calls`, with what to do with it. `throwing` makes a loader that throws before it returns a
 * promise.
 */
export function controlledImageLoader(): { loader: ImageLoader; calls: LoaderCall[] } {
  const calls: LoaderCall[] = [];
  const loader: ImageLoader = ({ attachment, signal }) =>
    new Promise((resolve, reject) => {
      calls.push({
        attachment,
        signal,
        answer: (file) => {
          resolve(file);
        },
        fail: () => {
          reject(new Error('the loader failed'));
        },
      });
    });

  return { loader, calls };
}

/** A loader that throws when it is called, instead of returning a promise that rejects. */
export function throwingImageLoader(): ImageLoader {
  return () => {
    throw new Error('the loader threw');
  };
}
