import { useEffect, useState } from 'react';
import type { AttachmentRef } from '@sheavly/protocol/attachment/attachment.types';
import { checkImage } from './image-check.utils.js';
import { useImageLoader } from './image-loader.helper.js';
import type { ImageLoader, ImageState, LoadedFile } from './images.types.js';

/** What a finished load left behind, with what it was for, so a state is never shown for another image. */
type Settled = {
  attachment: AttachmentRef;
  loader: ImageLoader;
  state: Exclude<ImageState, { status: 'loading' }>;
};

/** Asks the loader, turning a loader that throws instead of rejecting into a rejection. */
function loadFile(params: {
  loader: ImageLoader;
  attachment: AttachmentRef;
  signal: AbortSignal;
}): Promise<LoadedFile> {
  const { loader, attachment, signal } = params;

  return new Promise((resolve) => {
    resolve(loader({ attachment, signal }));
  });
}

/**
 * The state of the image an attachment is, for the page: it asks the loader once, checks what comes
 * back and, only for a file that passes, makes a `blob:` address for it. The one place a page
 * makes such an address, so the one place that revokes it: when the component goes away, when
 * the attachment or the loader changes, and when a second mount (StrictMode) starts over. An answer
 * that arrives after any of those is dropped before an address is made, so none is made for
 * nothing. A load that never answers stays `loading`.
 */
export function useCheckedImage(attachment: AttachmentRef): ImageState {
  const loader = useImageLoader();
  const [settled, setSettled] = useState<Settled | undefined>(undefined);

  useEffect(() => {
    if (loader === undefined) return undefined;

    const controller = new AbortController();
    let url: string | undefined;
    const settle = (state: Settled['state']) => {
      // An answer for an image nobody wants any more changes nothing.
      if (!controller.signal.aborted) setSettled({ attachment, loader, state });
    };

    const judge = (answer: unknown): Settled['state'] => {
      const checked = checkImage(answer);

      if (checked.kind === 'refused') return { status: 'refused', reason: checked.reason };

      // Only for an image somebody still wants: an address made after the abort would never be revoked.
      if (controller.signal.aborted) return { status: 'refused', reason: 'failed' };

      url = URL.createObjectURL(checked.blob);

      return { status: 'ready', url };
    };

    // `allSettled`, not a catch: whatever the loader threw, or the check after it, is dropped on
    // purpose (its text may name a path or a token), and the page says one fixed line, which a user
    // can act on whatever the cause. So every load ends in `ready` or refused, never `loading` for good.
    const loading = loadFile({ loader, attachment, signal: controller.signal }).then(judge);

    void Promise.allSettled([loading]).then(([outcome]) => {
      settle(
        outcome?.status === 'fulfilled' ? outcome.value : { status: 'refused', reason: 'failed' },
      );
    });

    return () => {
      controller.abort();

      if (url === undefined) return;

      // The address is dead from here: nothing may keep showing it, not even for a moment.
      URL.revokeObjectURL(url);
      setSettled(undefined);
    };
  }, [attachment, loader]);

  if (loader === undefined) return { status: 'refused', reason: 'unavailable' };

  if (settled?.attachment !== attachment || settled.loader !== loader) return { status: 'loading' };

  return settled.state;
}
