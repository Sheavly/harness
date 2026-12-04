import type { Provider } from '@sheavly/core/provider/provider.types';
import type { Model } from '@sheavly/protocol/model/model.types';

/**
 * Narrows what a provider takes as it is to what its model takes: the model's own `native` list
 * (`[]` for a model that cannot see files, so it gets text and placeholders) applies to whatever
 * the adapter sends. A model's list never adds a type: the adapter decides what it can send, and
 * a model with no list takes all of it. The list is captured when the provider is built, like the
 * context window, so an edited file applies from the next build.
 */
export function withModelNative(params: { provider: Provider; model: Model }): Provider {
  const { provider, model } = params;
  const taken = model.native ? [...model.native] : undefined;

  return {
    stream: (request) => provider.stream(request),
    // A wrapper keeps what it does not change, whatever order it is stacked in.
    get contextWindow() {
      return provider.contextWindow;
    },
    get native() {
      if (taken === undefined) return provider.native;

      return (provider.native ?? []).filter((type) => taken.includes(type));
    },
  };
}
