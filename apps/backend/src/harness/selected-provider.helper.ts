import type { ProviderRequest } from '@sheavly/core/provider/provider.types';
import type { ModelSelection } from '@sheavly/protocol/model/model.types';
import type { ModelChoice } from '@sheavly/protocol/server/server.types';
import { modelNameKey, offerableModelName } from '@sheavly/tools/sub-agent/sub-agent.utils';
import type {
  ModelPin,
  SelectedProvider,
  SubAgentModels,
} from '@sheavly/tools/sub-agent/sub-agent.types';
import { SetupError } from '../errors/setup.errors.js';
import type { ModelSwitch } from './harness.types.js';

/** Captures a sub-agent's provider and effort without changing the profile's remembered choice. */
export function selectedProvider(params: {
  models: ModelSwitch;
  onModelCall: ((request: ProviderRequest) => void) | undefined;
}): SelectedProvider {
  const { models, onModelCall } = params;
  const choice = models.choices.find(({ id }) => id === models.switch.active);

  if (!choice) {
    throw new SetupError({
      reason: 'invalid',
      message: 'No model is selected for this sub-agent.',
    });
  }

  return providerFor({
    models,
    onModelCall,
    selection: { modelId: choice.id, effort: models.switch.activeEffort ?? 'medium' },
  });
}

/**
 * The provider of a restored sub-agent: the model and effort it was stored on (`pin`), if that
 * model is still one of `models.choices`. A model that is gone answers nothing (the caller tells
 * whoever woke the sub-agent); it never becomes the active one in its place, and the active model
 * is left as it is.
 */
export function pinnedProvider(params: {
  models: ModelSwitch;
  onModelCall: ((request: ProviderRequest) => void) | undefined;
  pin: ModelPin;
}): SelectedProvider | undefined {
  const { models, onModelCall, pin } = params;

  if (!models.choices.some(({ id }) => id === pin.modelId)) return undefined;

  return providerFor({
    models,
    onModelCall,
    selection: { modelId: pin.modelId, effort: pin.effort ?? 'medium' },
  });
}

/**
 * The models a session may start a sub-agent on by name: each of `models.choices` by its `name`,
 * matched ignoring case and outer whitespace. A name two models share is not offered (a name
 * must pick one model), and neither is one `offerableModelName` refuses (blank, too long, or not
 * the same once printed as one line), so it is neither listed nor selectable. A sub-agent runs at
 * the effort the choice carries, else medium, and the active model and effort are left as they are.
 */
export function namedModels(params: {
  models: ModelSwitch;
  onModelCall: ((request: ProviderRequest) => void) | undefined;
}): SubAgentModels {
  const { models, onModelCall } = params;
  const byName = new Map<string, ModelChoice[]>();

  // Read once: a conversation's choices are not changed after it starts.
  for (const choice of models.choices) {
    const offerable = offerableModelName(choice.name);

    if (offerable === undefined) continue;

    const key = modelNameKey(offerable);

    byName.set(key, [...(byName.get(key) ?? []), choice]);
  }

  const offered = [...byName.values()].flatMap((same) => (same.length === 1 ? same : []));
  const choiceOf = (name: string) =>
    offered.find((each) => modelNameKey(each.name) === modelNameKey(name));

  return {
    names: offered.map(({ name }) => name.trim()),
    select: (name) => {
      const choice = choiceOf(name);

      if (!choice) return undefined;

      return providerFor({
        models,
        onModelCall,
        selection: { modelId: choice.id, effort: choice.effort ?? 'medium' },
      });
    },
    idOf: (name) => choiceOf(name)?.id,
  };
}

/** The provider that stays on `selection`'s model, at its effort, and reports each call it makes. */
function providerFor(params: {
  models: ModelSwitch;
  onModelCall: ((request: ProviderRequest) => void) | undefined;
  selection: ModelSelection;
}): SelectedProvider {
  const { models, onModelCall, selection } = params;
  const pinned = models.switch.pinned(selection.modelId);

  return {
    selection,
    provider: {
      stream(request: ProviderRequest) {
        const selected = { ...request, effort: selection.effort };

        onModelCall?.(selected);

        return pinned.stream(selected);
      },
      // The sub-agent stays on this model, so it is told this model's window.
      contextWindow: pinned.contextWindow,
      native: pinned.native,
      nativeLimits: pinned.nativeLimits,
    },
  };
}
