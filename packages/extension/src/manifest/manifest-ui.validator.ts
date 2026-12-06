import {
  MAX_EXTENSION_NAME_CHARS,
  QUALIFIED_NAME_PATTERN,
} from '@sheavly/protocol/extension/extension.constants';
import { EXTENDED_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { VIEW_SURFACES } from '@sheavly/protocol/views/views.constants';
import { z } from 'zod';
import { MAX_LIST_SIZE } from './manifest.constants.js';

/** A view kind or a stream: `<extension>.<name>`, as the protocol names a view's kind. */
const uiName = z
  .string()
  .max(MAX_EXTENSION_NAME_CHARS)
  .regex(QUALIFIED_NAME_PATTERN, 'must be <extension>.<name>, lowercase words joined by hyphens');

/**
 * `ui`: what an extension may show with `context.ui`, as data an installer can read before any
 * code runs. `views` are the view kinds it may put, `surfaces` where, `streams` the frame streams
 * it may bind (live media, not on the wire yet) and `proposed` the extended components it opts
 * into. Everything defaults to empty, so an extension that declares nothing can show nothing.
 */
export const manifestUiSchema = z
  .strictObject({
    views: z.array(uiName).max(MAX_LIST_SIZE).default([]),
    surfaces: z.array(z.enum(VIEW_SURFACES)).max(VIEW_SURFACES.length).default([]),
    streams: z.array(uiName).max(MAX_LIST_SIZE).default([]),
    proposed: z
      .array(z.enum(EXTENDED_COMPONENT_TYPES))
      .max(EXTENDED_COMPONENT_TYPES.length)
      .default([]),
  })
  .prefault({});
