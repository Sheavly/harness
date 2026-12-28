import type { Settings } from '@sheavly/extension/extension/extension.types';
import { settingKey } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import type { BrowserSettings } from './browser-settings.types.js';

// src/settings/ and dist/settings/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

const HEADLESS = settingKey({ manifest, name: 'browser.headless', type: 'boolean' });
const ASK_BEFORE_VISIT = settingKey({
  manifest,
  name: 'browser.ask-before-visit',
  type: 'boolean',
});
const ALLOWED_ORIGINS = settingKey({
  manifest,
  name: 'browser.allowed-origins',
  type: 'string-list',
});
const BLOCKED_ORIGINS = settingKey({
  manifest,
  name: 'browser.blocked-origins',
  type: 'string-list',
});
const BLOCK_THIRD_PARTY = settingKey({
  manifest,
  name: 'browser.block-third-party-requests',
  type: 'boolean',
});
const EXECUTABLE_PATH = settingKey({ manifest, name: 'browser.executable-path', type: 'string' });
const MAX_PAGE_BYTES = settingKey({ manifest, name: 'browser.max-page-bytes', type: 'number' });
const MAX_SCREENSHOT_BYTES = settingKey({
  manifest,
  name: 'browser.max-screenshot-bytes',
  type: 'number',
});
const MAX_PAGES = settingKey({ manifest, name: 'browser.max-pages', type: 'number' });
const ACTION_TIMEOUT_MS = settingKey({
  manifest,
  name: 'browser.action-timeout-ms',
  type: 'number',
});

/** The browser's settings as the user set them, or the manifest's defaults. */
export function readBrowserSettings(settings: Settings): BrowserSettings {
  return {
    headless: settings.get(HEADLESS),
    askBeforeVisit: settings.get(ASK_BEFORE_VISIT),
    allowedOrigins: settings.get(ALLOWED_ORIGINS),
    blockedOrigins: settings.get(BLOCKED_ORIGINS),
    blockThirdPartyRequests: settings.get(BLOCK_THIRD_PARTY),
    executablePath: settings.get(EXECUTABLE_PATH),
    maxPageBytes: settings.get(MAX_PAGE_BYTES),
    maxScreenshotBytes: settings.get(MAX_SCREENSHOT_BYTES),
    maxPages: settings.get(MAX_PAGES),
    actionTimeoutMs: settings.get(ACTION_TIMEOUT_MS),
  };
}
