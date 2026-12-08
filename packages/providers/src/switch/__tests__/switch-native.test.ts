import { describe, expect, it } from 'vitest';
import { nativeTypesOf } from '@sheavly/core/attachment/attachment.utils';
import type { Provider } from '@sheavly/core/provider/provider.types';
import { ProviderSwitch } from '../switch.service.js';

const named = (native?: readonly string[]): Provider => ({
  native,
  async *stream() {
    yield { type: 'done', stopReason: 'end_turn' };
  },
});

describe('ProviderSwitch: the media types a model takes', () => {
  it('reports those of whichever provider is active, read live, and none when it says none', () => {
    const providers = new ProviderSwitch()
      .add('a', named(['image/png']))
      .add('b', named(['image/png', 'application/pdf']))
      .add('c', named());

    expect(providers.native).toEqual(['image/png']);
    providers.use('b');
    expect(providers.native).toEqual(['image/png', 'application/pdf']);
    providers.use('c');
    expect(providers.native).toBeUndefined();
    expect(new ProviderSwitch().native).toBeUndefined();
  });

  it('takes no native type when nothing declares one: no active provider, or one that says nothing', () => {
    const providers = new ProviderSwitch().add('c', named());

    expect(nativeTypesOf(new ProviderSwitch())).toEqual([]);
    providers.use('c');
    expect(nativeTypesOf(providers)).toEqual([]);
  });

  it('keeps an empty list as it is: a model that cannot see images is not given them', () => {
    const providers = new ProviderSwitch().add('a', named([]));

    expect(providers.native).toEqual([]);
  });

  it('reports the file limits of whichever provider is active, live, and of a pinned one', () => {
    const limited = (maxImageSide: number): Provider => ({
      ...named(['image/png']),
      nativeLimits: { maxImageSide },
    });
    const providers = new ProviderSwitch()
      .add('a', limited(8_000))
      .add('b', limited(2_000))
      .add('c', named(['image/png']));

    expect(providers.nativeLimits).toEqual({ maxImageSide: 8_000 });
    providers.use('b');
    expect(providers.nativeLimits).toEqual({ maxImageSide: 2_000 });
    providers.use('c');
    expect(providers.nativeLimits).toBeUndefined();
    providers.setEffort({ name: 'a', effort: 'high' });
    expect(providers.pinned('a').nativeLimits).toEqual({ maxImageSide: 8_000 });
  });

  it('passes the list of a pinned provider on, with or without an effort set', () => {
    const providers = new ProviderSwitch()
      .add('a', named(['image/png']))
      .add('b', named(['image/webp']));

    expect(providers.pinned('a').native).toEqual(['image/png']);
    providers.setEffort({ name: 'a', effort: 'high' });
    providers.use('b');
    expect(providers.pinned('a').native).toEqual(['image/png']);
  });
});
