import type { SelectedProvider, SubAgentOptions } from './sub-agent.types.js';

/**
 * `options` with the provider the sub-agent was pinned to, still holding the live `tools` and
 * `hooks` of `options` (copied as descriptors, so a getter stays a getter): a `start_agent` the
 * sub-agent calls later reads what is shared at that call, not what was shared when it started.
 * Every descriptor is copied as configurable, so options the caller froze still work, as they did
 * when the options were spread.
 */
export function pinProvider(params: {
  options: SubAgentOptions;
  selected: SelectedProvider;
}): SubAgentOptions {
  const { options, selected } = params;
  const original: PropertyDescriptorMap = Object.getOwnPropertyDescriptors(options);
  const copied: PropertyDescriptorMap = {};

  for (const key of Reflect.ownKeys(original)) {
    copied[key] = { ...original[key], configurable: true };
  }

  const pinned = Object.defineProperties({}, copied);

  return Object.defineProperties(pinned, {
    provider: { value: selected.provider, enumerable: true, writable: true, configurable: true },
    selectProvider: {
      value: () => selected,
      enumerable: true,
      writable: true,
      configurable: true,
    },
  }) as SubAgentOptions;
}
