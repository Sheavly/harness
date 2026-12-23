import type { ViewOwner } from '@sheavly/protocol/views/views.types';

/** The owner of the views the frame tests follow streams for: the extension `browser`. */
export const BROWSER: ViewOwner = { by: 'extension', extension: 'browser' };
