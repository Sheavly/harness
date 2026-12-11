import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { unknownModelRefusal } from './sub-agent.prompt.js';
import type { SelectedProvider, SubAgentOptions } from './sub-agent.types.js';

/**
 * The provider a new sub-agent runs on: the model `start_agent` was asked for by name, else the
 * parent's own (`selectProvider`, or the parent's provider). Throws a `ToolCallError` (`invalid_input`)
 * for a name the app does not offer, before any session exists, so nothing is started.
 */
export function providerForNewAgent(params: {
  options: SubAgentOptions;
  model: string | undefined;
}): SelectedProvider {
  const { options, model } = params;

  if (model === undefined) return options.selectProvider?.() ?? { provider: options.provider };

  const selected = options.models?.select(model);

  if (selected) return selected;

  throw new ToolCallError({
    reason: 'invalid_input',
    message: unknownModelRefusal({ name: model, names: options.models?.names ?? [] }),
  });
}
