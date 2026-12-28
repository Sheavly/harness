import { describe, expect, it } from 'vitest';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { readBrowserSettings } from '../../settings/browser-settings.helper.js';
import { activateBrowser } from '../../testing/browser-host.fake.js';

const manifest = readManifest(new URL('../../../sheavly.json', import.meta.url));

describe('the browser extension', () => {
  it('activates on the run services it declares, with the manifest read by readManifest', async () => {
    const { failed } = await activateBrowser({});

    expect(failed).toEqual([]);
    expect(manifest.name).toBe('browser');
  });

  it('refuses a setting of the wrong type when the host is built, not at the first page', async () => {
    await expect(activateBrowser({ settings: { 'browser.headless': 'yes' } })).rejects.toThrow(
      /browser\.headless/,
    );
  });

  it('reads every setting with the manifest default when the user sets none', () => {
    const settings = readBrowserSettings({ get: (key) => key.default });

    expect(settings).toEqual({
      headless: false,
      askBeforeVisit: false,
      allowedOrigins: [],
      blockedOrigins: [],
      blockThirdPartyRequests: false,
      executablePath: '',
      maxPageBytes: 50000,
      maxScreenshotBytes: 1000000,
      maxPages: 1,
      actionTimeoutMs: 15000,
    });
  });

  it('is off by default and a user can turn strict mode on', () => {
    const on = readBrowserSettings({
      get: (key) =>
        key.name === 'browser.block-third-party-requests' ? (true as never) : key.default,
    });

    expect(on.blockThirdPartyRequests).toBe(true);
    expect(readBrowserSettings({ get: (key) => key.default }).blockThirdPartyRequests).toBe(false);
  });

  it('is headless by default and a user can turn that off', () => {
    const settings = readBrowserSettings({
      get: (key) => (key.name === 'browser.headless' ? (false as never) : key.default),
    });

    expect(settings.headless).toBe(false);
  });

  it('holds every setting to the user: a repository file may not widen the allowed origins', () => {
    const scopes = Object.fromEntries(
      (manifest.settings ?? []).map((setting) => [setting.name, setting.scope]),
    );

    expect(scopes['browser.allowed-origins']).toBe('user');
    expect(scopes['browser.executable-path']).toBe('user');
    expect(scopes['browser.headless']).toBe('user');
    expect(scopes['browser.ask-before-visit']).toBe('user');
  });
});
