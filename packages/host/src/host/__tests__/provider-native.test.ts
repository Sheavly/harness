import { describe, expect, it } from 'vitest';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { fakeExtension } from '@sheavly/extension/testing/extension.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { ModelScope } from '../../run-services/model.service.js';
import { ScopeGuard } from '../../run-services/scope-guard.service.js';
import { createHarness } from '../host.helper.js';

/**
 * A provider whose native media types and file limits change, as a switch that moves to another
 * model does.
 */
function switching() {
  const state: { native: readonly string[] | undefined; limits: Provider['nativeLimits'] } = {
    native: ['image/png'],
    limits: { maxImageSide: 8_000 },
  };
  const provider: Provider = {
    ...scriptedProvider([]),
    get native() {
      return state.native;
    },
    get nativeLimits() {
      return state.limits;
    },
  };

  return { state, provider };
}

/** The model scope an extension that may call the model is given for `provider`. */
function scopeOf(provider: Provider) {
  const extension = fakeExtension({ name: 'notes', grants: ['model:call'] });
  const guard = new ScopeGuard({
    extension: {
      name: 'notes',
      manifest: extension.manifest,
      contributedTools: () => [],
      contributedNodeKinds: () => [],
    },
    service: 'model',
  });

  return new ModelScope({ guard, provider });
}

describe('the harness’s provider wrapper keeps what it does not change', () => {
  it('passes the media types the model takes through, live, when it taps every model call', () => {
    const { state, provider } = switching();
    const tapped = createHarness({ provider, title: 'chat', onModelCall: () => undefined });

    expect(tapped.provider.native).toEqual(['image/png']);
    state.native = [];
    expect(tapped.provider.native).toEqual([]);
    state.native = undefined;
    expect(tapped.provider.native).toBeUndefined();
  });

  it('passes the file limits of the API through, live, when it taps every model call', () => {
    const { state, provider } = switching();
    const tapped = createHarness({ provider, title: 'chat', onModelCall: () => undefined });

    expect(tapped.provider.nativeLimits).toEqual({ maxImageSide: 8_000 });
    state.limits = undefined;
    expect(tapped.provider.nativeLimits).toBeUndefined();
  });

  it('is the provider itself when nothing taps it', () => {
    const { provider } = switching();

    expect(createHarness({ provider, title: 'chat' }).provider).toBe(provider);
  });
});

describe('the model service an extension is given', () => {
  it('reads the media types the model takes live, like the context window', () => {
    const { state, provider } = switching();
    const scope = scopeOf(provider);

    expect(scope.native).toEqual(['image/png']);
    state.native = ['application/pdf'];
    expect(scope.native).toEqual(['application/pdf']);
  });

  it('reads the file limits of the API live too', () => {
    const { state, provider } = switching();
    const scope = scopeOf(provider);

    expect(scope.nativeLimits).toEqual({ maxImageSide: 8_000 });
    state.limits = { maxImageSide: 2_000 };
    expect(scope.nativeLimits).toEqual({ maxImageSide: 2_000 });
  });
});
