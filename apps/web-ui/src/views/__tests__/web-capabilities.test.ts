import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { attachedUiCapabilitiesSchema } from '@sheavly/protocol/subscription/ui-capabilities.validator';
import { CORE_COMPONENT_TYPES } from '@sheavly/protocol/view/component.constants';
import { capabilitiesOf, defineCatalogue } from '@sheavly/ui-runtime/catalogue/catalogue.utils';
import type { ViewFeed } from '@sheavly/ui-runtime/runtime/runtime.types';
import { webCatalogue } from '../../catalogue/web-catalogue.utils.js';
import { SCRIPTED_ID, scriptedChannels } from '../../testing/scripted-channels.fake.js';
import { createWebRuntime } from '../create-web-runtime.helper.js';
import { WEB_ANNOUNCED_SURFACES } from '../views.constants.js';
import { webAttachedUi, webCapabilities } from '../web-capabilities.utils.js';

const quietFeed: ViewFeed = { subscribe: () => () => undefined, requestSnapshot: () => undefined };

describe('what the web UI announces to the runtime', () => {
  it('is what the catalogue and the surfaces it draws derive, and nothing written by hand', () => {
    expect(webCapabilities()).toEqual(
      capabilitiesOf({ catalogue: webCatalogue, surfaces: WEB_ANNOUNCED_SURFACES }),
    );
  });

  it('holds only `media` of the extended components, so every other arrives degraded, and draws the status bar, panels and notifications', () => {
    expect(webCapabilities()).toEqual({
      components: ['media'],
      surfaces: ['status', 'panel', 'notification'],
    });
    expect(WEB_ANNOUNCED_SURFACES).toEqual(['status', 'panel', 'notification']);
  });

  it('tells the server the same: its components and surfaces, the catalogue it is written with, the sources it follows (frames among them) and the input it takes', () => {
    expect(webAttachedUi()).toEqual({
      catalogue: { major: 1, minor: 0 },
      components: ['media'],
      surfaces: ['status', 'panel', 'notification'],
      sources: ['node-output', 'node-entries', 'frames'],
      input: ['pointer', 'wheel', 'key', 'text'],
    });
    expect(attachedUiCapabilitiesSchema.safeParse(webAttachedUi()).success).toBe(true);
  });

  it('draws all 16 core components, each as a function', () => {
    expect(CORE_COMPONENT_TYPES).toHaveLength(16);

    for (const type of CORE_COMPONENT_TYPES) {
      expect(typeof Reflect.get(webCatalogue, type), type).toBe('function');
    }
  });

  it('is what a runtime made for the page announces to the views it resolves', () => {
    const { client } = scriptedChannels();

    for (const widthClass of ['narrow', 'medium', 'wide'] as const) {
      const runtime = createWebRuntime({ client, id: SCRIPTED_ID, feed: quietFeed, widthClass });

      expect(runtime.capabilities()).toEqual(webCapabilities());
      expect(runtime.widthClass()).toBe(widthClass);
      runtime.close();
    }
  });
});

describe('the announcement follows the catalogue and the surfaces, so it cannot drift', () => {
  const withExtra = defineCatalogue<ReactNode>({ ...webCatalogue, row: () => null });

  it('announces a component the catalogue gains, and only that one', () => {
    expect(capabilitiesOf({ catalogue: withExtra, surfaces: [] })).toEqual({
      components: ['row', 'media'],
      surfaces: [],
    });
  });

  it('announces a surface the page starts to draw, and only that one', () => {
    expect(capabilitiesOf({ catalogue: webCatalogue, surfaces: ['status'] })).toEqual({
      components: ['media'],
      surfaces: ['status'],
    });
  });

  it('changes when either does', () => {
    const now = webCapabilities();

    expect(capabilitiesOf({ catalogue: withExtra, surfaces: [] })).not.toEqual(now);
    expect(capabilitiesOf({ catalogue: webCatalogue, surfaces: ['panel'] })).not.toEqual(now);
  });
});
