import { createContext, useContext } from 'react';
import type { ImageLoader } from './images.types.js';

/**
 * Where the page gets the bytes of an image. The app provides one that downloads through the
 * gateway; a test provides a fake that answers with scripted bytes. With none provided an image
 * says it cannot be loaded and draws its description, so a catalogue drawn with no loader (a
 * conformance fixture, a test of another component) still shows what the view says.
 */
const ImageLoaderContext = createContext<ImageLoader | undefined>(undefined);

export const ImageLoaderProvider = ImageLoaderContext.Provider;

/** The loader the page was given, or nothing when it has none. */
export function useImageLoader(): ImageLoader | undefined {
  return useContext(ImageLoaderContext);
}
