import { describe, expect, it } from 'vitest';
import { createUiRuntime } from '@sheavly/ui-runtime/runtime/runtime.helper';
import { putEntry } from '@sheavly/ui-runtime/testing/view-entries.fake';
import { fakeViewFeed } from '@sheavly/ui-runtime/testing/view-feed.fake';
import { Surface } from '../../surface/surface.helper.js';
import { countingCatalogue } from '../../testing/counting-catalogue.fake.js';
import { mountElement } from '../../testing/react-render.fake.js';
import { startSession } from '../../testing/session.fake.js';
import { MissingUiRuntimeProviderError, MissingViewFrameError } from '../provider.errors.js';
import { UiRuntimeProvider } from '../provider.helper.js';

describe('UiRuntimeProvider', () => {
  it('gives the runtime and the catalogue to the components below it', () => {
    const { emit, text } = startSession({
      catalogue: countingCatalogue().catalogue,
      children: <Surface name="transcript" />,
    });

    emit(putEntry({ root: { type: 'text', id: 't', content: 'hello' } }));

    expect(text()).toBe('⬡ build\nhello');
  });

  it('holds no subscription of its own: only the components that read the runtime do', () => {
    const { active } = startSession({
      catalogue: countingCatalogue().catalogue,
      children: null,
    });

    expect(active()).toBe(0);
  });

  it('needs a frame: leaving it out is a type error, and JavaScript that does is refused', () => {
    const { catalogue } = countingCatalogue();
    const runtime = createUiRuntime({
      feed: fakeViewFeed().feed,
      capabilities: { components: [], surfaces: [] },
    });
    // @ts-expect-error `frame` is required: an app cannot draw a view without one.
    const noFrame = <UiRuntimeProvider runtime={runtime} catalogue={catalogue} />;
    const notAFunction = (
      <UiRuntimeProvider runtime={runtime} catalogue={catalogue} frame={undefined as never} />
    );

    expect(noFrame).toBeDefined();
    expect(() => mountElement(notAFunction)).toThrow(MissingViewFrameError);
    expect(() => mountElement(notAFunction)).toThrow('needs a frame');
    runtime.close();
  });

  it('refuses a Surface outside it, naming the component', () => {
    expect(() => mountElement(<Surface name="transcript" />)).toThrow(
      MissingUiRuntimeProviderError,
    );
    expect(() => mountElement(<Surface name="transcript" />)).toThrow(
      'Surface must be used inside a UiRuntimeProvider',
    );
  });
});
