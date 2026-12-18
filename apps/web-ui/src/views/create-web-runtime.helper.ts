import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { WidthClass } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import type { UiRuntime, ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import { actionPortOf } from '../ports/action-port.helper.js';
import type { WebClient } from '../ports/ports.types.js';
import { sourcePortOf } from '../ports/source-port.helper.js';
import { webCapabilities } from './web-capabilities.utils.js';

/**
 * The runtime of the page for one width class: fed by `feed`, announcing what the page draws
 * (`webCapabilities`), sending actions and following live sources through `client`. The page makes
 * every runtime here, so every one announces the same; the caller closes it.
 */
export function createWebRuntime(params: {
  client: WebClient;
  id: ConversationId;
  feed: ViewFeed;
  widthClass: WidthClass;
}): UiRuntime {
  const { client, id, feed, widthClass } = params;

  return createUiRuntime({
    feed,
    capabilities: webCapabilities(),
    widthClass,
    actions: actionPortOf({ client, id }),
    sources: sourcePortOf({ client, id }),
  });
}
