import type { StreamEvent } from '@sheavly/core/message/message.types';
import type {
  NativeLimits,
  Provider,
  ProviderRequest,
} from '@sheavly/core/provider/provider.types';
import { ProviderSwitchError } from '../errors/providers.errors.js';
import type { ModelEffort } from '@sheavly/protocol/model/model.types';

/**
 * A Provider that forwards to whichever named provider is currently active,
 * so the model backend can be swapped while an agent is running.
 *
 * Swaps take effect on the next model call. A stream already in progress
 * finishes on the provider it started with.
 *
 * States and transitions (the active name is `none` or one added provider):
 *
 * | From            | Operation        | To                                              |
 * | --------------- | ---------------- | ----------------------------------------------- |
 * | none            | `add(n)`         | active `n`                                      |
 * | active `a`      | `add(n)`         | active `a` (a repeated name replaces its provider) |
 * | any             | `use(n)`         | active `n`; an unknown `n` is refused           |
 * | active `a`      | `remove(a)`      | the first remaining provider, or none           |
 * | active `a`      | `remove(n ≠ a)`  | active `a`                                      |
 * | any             | `remove(unknown)`| refused                                         |
 * | none            | `stream`         | refused (`none_active`)                         |
 *
 * `remove` also forgets the provider's effort. An effort is read when a call starts (`stream`) or when
 * a provider is pinned, never later, so removing a provider changes neither a stream in flight
 * nor a provider already pinned.
 */
export class ProviderSwitch implements Provider {
  private readonly providers = new Map<string, Provider>();
  private activeName: string | undefined;
  private readonly efforts = new Map<string, ModelEffort>();

  /** Adds (or replaces) a named provider. The first one added becomes active. */
  add(name: string, provider: Provider): this {
    this.providers.set(name, provider);
    this.activeName ??= name;

    return this;
  }

  /**
   * Removes a named provider and its effort. If it was active, the first remaining provider (in the
   * order added) becomes active, or none is. Throws a `ProviderSwitchError` (`unknown`) for a name
   * that was never added. A stream in flight and a provider already `pinned` are unaffected.
   */
  remove(name: string): void {
    if (!this.providers.has(name)) throw this.#unknown(name);

    this.providers.delete(name);
    this.efforts.delete(name);

    if (this.activeName === name) this.activeName = this.names()[0];
  }

  use(name: string): void {
    if (!this.providers.has(name)) throw this.#unknown(name);

    this.activeName = name;
  }

  #unknown(name: string): ProviderSwitchError {
    return new ProviderSwitchError({
      reason: 'unknown',
      message: `Unknown provider: ${name} (available: ${this.names().join(', ') || 'none'})`,
    });
  }

  get active(): string | undefined {
    return this.activeName;
  }

  get activeEffort(): ModelEffort | undefined {
    return this.activeName ? this.efforts.get(this.activeName) : undefined;
  }

  /** Changes future calls only; a pinned provider captures its effort when pinned. */
  setEffort(params: { name: string; effort: ModelEffort }): void {
    if (!this.providers.has(params.name)) {
      throw new ProviderSwitchError({
        reason: 'unknown',
        message: `Unknown provider: ${params.name}`,
      });
    }

    this.efforts.set(params.name, params.effort);
  }

  names(): string[] {
    return [...this.providers.keys()];
  }

  /**
   * The provider added under `key`, which stays on it whatever the switch is set to: for a run
   * pinned to one model (a sub-agent) while the main session switches around. A key is whatever
   * the caller added the provider under; a host registers a model's provider under the model's
   * id, never its display name. Throws a `ProviderSwitchError` (`unknown`) for a key that was
   * never added.
   */
  pinned(key: string): Provider {
    const provider = this.providers.get(key);

    if (!provider) throw this.#unknown(key);

    const effort = this.efforts.get(key);

    if (!effort) return provider;

    return {
      stream: (request) => provider.stream({ ...request, effort }),
      get contextWindow() {
        return provider.contextWindow;
      },
      get native() {
        return provider.native;
      },
      get nativeLimits() {
        return provider.nativeLimits;
      },
    };
  }

  /** The active provider's window, so it follows a swap; none when it reports none. */
  get contextWindow(): number | undefined {
    return this.activeName ? this.providers.get(this.activeName)?.contextWindow : undefined;
  }

  /** The active provider's native media types, read live like the window. */
  get native(): readonly string[] | undefined {
    return this.activeName ? this.providers.get(this.activeName)?.native : undefined;
  }

  /** The active provider's file limits, read live like its native types. */
  get nativeLimits(): NativeLimits | undefined {
    return this.activeName ? this.providers.get(this.activeName)?.nativeLimits : undefined;
  }

  stream(request: ProviderRequest): AsyncIterable<StreamEvent> {
    const provider = this.activeName ? this.providers.get(this.activeName) : undefined;

    if (!provider) {
      throw new ProviderSwitchError({ reason: 'none_active', message: 'No active provider' });
    }

    const effort = this.activeEffort;

    return provider.stream(effort ? { ...request, effort } : request);
  }
}
