import { z } from 'zod';
import { ITEM_FORM } from './item-model-for-agent-channels.constants.js';

/**
 * The first entry of an agent channel in the earlier form, as the step looks for it: `opened` for a
 * node of kind `agent`, with no `format` (a `format` of any value names a form, so the channel is
 * not the earlier one). A frozen copy, written out here and imported from nowhere.
 */
export const earlierAgentOpeningSchema = z.looseObject({
  type: z.literal('opened'),
  node: z.looseObject({ kind: z.literal('agent') }),
  format: z.undefined().exactOptional(),
});

/**
 * What the step's check needs of a channel it converted: the first entry, `opened`, names the item
 * form. The entries that follow are the live transform's, pinned by the step's golden output.
 */
export const itemFormOpeningSchema = z.looseObject({
  type: z.literal('opened'),
  format: z.literal(ITEM_FORM),
});
