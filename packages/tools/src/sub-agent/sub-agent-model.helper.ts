import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import {
  NO_MODEL_ALLOWED_REFUSAL,
  ownModelNotAllowedRefusal,
  unknownModelRefusal,
} from './sub-agent.prompt.js';
import type { SelectedProvider, SubAgentOptions } from './sub-agent.types.js';

/**
 * The provider a new sub-agent runs on: the model `start_agent` was asked for by name, else the
 * parent's own (`selectProvider`, or the parent's provider). Throws a `ToolCallError` before any
 * session exists, so nothing is started: `invalid_input` for a name the app does not offer, and
 * `forbidden` when the models are restricted (`SubAgentModels.allows`) and the call names none
 * while the parent's own model is not allowed, or no model is allowed at all.
 */
export function providerForNewAgent(params: {
  options: SubAgentOptions;
  model: string | undefined;
}): SelectedProvider {
  const { options, model } = params;
  const models = options.models;

  if (models?.allows && models.names.length === 0) {
    throw new ToolCallError({ reason: 'forbidden', message: NO_MODEL_ALLOWED_REFUSAL });
  }

  if (model === undefined) return ownProvider(options);

  const selected = models?.select(model);

  if (selected) return selected;

  throw new ToolCallError({
    reason: 'invalid_input',
    message: unknownModelRefusal({
      name: model,
      names: models?.names ?? [],
      restricted: models?.allows !== undefined,
    }),
  });
}

/** The parent's own provider, refused when the models are restricted and its model is not allowed. */
function ownProvider(options: SubAgentOptions): SelectedProvider {
  const own = options.selectProvider?.() ?? { provider: options.provider };
  const allows = options.models?.allows;

  if (allows === undefined) return own;

  // A parent with no recorded model cannot be judged, so a restriction refuses it.
  if (own.selection !== undefined && allows(own.selection.modelId)) return own;

  throw new ToolCallError({
    reason: 'forbidden',
    message: ownModelNotAllowedRefusal(options.models?.names ?? []),
  });
}
