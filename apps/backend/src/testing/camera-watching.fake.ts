import { followFrames } from '@sheavly/client/live/follow-frames.helper';
import { conversationIdSchema } from '@sheavly/protocol/server/server.validator';
import { cameraExtension } from './camera-extension.fake.js';
import type { useServedExtensions } from './served-extensions.fake.js';

/**
 * Test-only: a conversation served with the camera extension (`served` is what
 * `useServedExtensions()` returned in the test file), the way to follow its streams with the real
 * client, and the extension's own `live` and `ui`.
 */
export async function watchingCamera(served: ReturnType<typeof useServedExtensions>) {
  const camera = cameraExtension();
  const world = await served.serve({ extensions: [camera.extension] });
  const id = conversationIdSchema.parse(world.id);
  const follow = (streams: string[], signal?: AbortSignal) =>
    followFrames({ client: world.client, id, streams, ...(signal && { signal }) });

  return { ...camera, world, id, follow };
}
