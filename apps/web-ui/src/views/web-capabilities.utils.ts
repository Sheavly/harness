import type { AttachedUiCapabilities } from '@sheavly/protocol/subscription/subscription.types';
import { capabilitiesOf } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { UiCapabilities } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import { webCatalogue } from '../catalogue/web-catalogue.utils.js';
import {
  WEB_ANNOUNCED_SURFACES,
  WEB_CATALOGUE_VERSION,
  WEB_INPUT,
  WEB_SOURCES,
} from './views.constants.js';

/**
 * What the page announces to the runtime, derived from what it can draw: the extended components
 * its catalogue holds (`media` only, so any other extended component arrives degraded to core
 * ones) and the optional surfaces it draws. It is the one place the announcement is made.
 */
export function webCapabilities(): UiCapabilities {
  return capabilitiesOf({ catalogue: webCatalogue, surfaces: WEB_ANNOUNCED_SURFACES });
}

/**
 * What the page tells the server it is, when it follows a conversation's views: what the runtime
 * announces, with the catalogue's version, the sources it follows (live frames among them) and the
 * input it takes for a live view: pointer, wheel, key and text.
 */
export function webAttachedUi(): AttachedUiCapabilities {
  const { components, surfaces } = webCapabilities();

  return {
    catalogue: WEB_CATALOGUE_VERSION,
    components: [...components],
    surfaces: [...surfaces],
    sources: [...WEB_SOURCES],
    input: [...WEB_INPUT],
  };
}
