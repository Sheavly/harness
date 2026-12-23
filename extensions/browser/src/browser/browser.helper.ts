import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { readBrowserSettings } from '../settings/browser-settings.helper.js';

// src/browser/ and dist/browser/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * Browser tools for agents. It reads its settings when it activates, so a setting of the wrong
 * type fails the activation and not the first page. It contributes no tool yet.
 */
export function createBrowserExtension(): Extension {
  return defineExtension({
    manifest,
    activate: ({ settings }) => {
      readBrowserSettings(settings);

      return {};
    },
  });
}
