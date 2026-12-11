import { describe, expect, it } from 'vitest';
import { ExtensionSettingError } from '../../errors/extension.errors.js';
import { settingKey } from '../../extension/extension.utils.js';
import { fakeExtension, fakeSetting } from '../../testing/extension.fake.js';
import type { SettingLayer } from '../setting-layers.types.js';
import { layerSettings } from '../setting-layers.utils.js';
import { settingInfos, settingsFor } from '../settings.utils.js';

/** `agents` declares one list setting a workspace may set, only while it is trusted. */
const AGENTS = fakeExtension({
  name: 'agents',
  settings: [
    fakeSetting({
      name: 'agents.allowed',
      default: [],
      scope: 'project',
      restricted: true,
      description: 'Which',
    }),
  ],
});

/** A layer holding `values`, labelled by the file it stands for. */
function layer(values: SettingLayer['values'], source = 'a.json'): SettingLayer {
  return { source, values };
}

describe('a list setting through the layers', () => {
  it('takes the list of the first layer that sets it, whole, never merged with another', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      global: layer({ 'agents.allowed': ['a', 'b'] }, 'global.json'),
      profile: layer({ 'agents.allowed': ['c'] }, 'profile.json'),
      workspace: layer({ 'agents.allowed': ['d'] }, 'workspace.json'),
      workspaceTrusted: true,
    });

    expect(layered.values['agents.allowed']).toEqual(['a', 'b']);
    expect(layered.sources['agents.allowed']).toBe('global');
  });

  it('takes an empty list as set: it is a value, not an absence', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      profile: layer({ 'agents.allowed': [] }),
      workspace: layer({ 'agents.allowed': ['d'] }),
      workspaceTrusted: true,
    });

    expect(layered.values['agents.allowed']).toEqual([]);
    expect(layered.sources['agents.allowed']).toBe('profile');
  });

  it('takes a workspace list only while the workspace is trusted, and says why when it is not', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      workspace: layer({ 'agents.allowed': ['d'] }),
      workspaceTrusted: false,
    });

    expect(layered.values).toEqual({});
    expect(layered.ignored).toEqual([
      { name: 'agents.allowed', layer: 'workspace', reason: 'restricted' },
    ]);
  });

  it.each(['global', 'profile'] as const)(
    'throws naming the %s file for a value that is not a list, without the value',
    (layerName) => {
      const run = () =>
        layerSettings({
          extensions: [AGENTS],
          [layerName]: layer({ 'agents.allowed': 'sk-live-secret' }, `${layerName}.json`),
          workspaceTrusted: true,
        });

      expect(run).toThrow(ExtensionSettingError);
      expect(run).toThrow(/declares it as a string-list, but the value is a string/);
      expect(run).not.toThrow(/sk-live-secret/);
    },
  );

  it('ignores a workspace value that is not a list, reporting it as the wrong type', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      workspace: layer({ 'agents.allowed': 'x' }),
      workspaceTrusted: true,
    });

    expect(layered.values).toEqual({});
    expect(layered.ignored).toEqual([
      { name: 'agents.allowed', layer: 'workspace', reason: 'wrong-type' },
    ]);
  });
});

describe('a list setting as an extension reads it', () => {
  const key = settingKey({
    manifest: AGENTS.manifest,
    name: 'agents.allowed',
    type: 'string-list',
  });

  it('is the user’s list, or the manifest’s default when none was set', () => {
    const read = (values: Record<string, readonly string[]>) =>
      settingsFor({ extension: AGENTS, values }).get(key);

    expect(read({})).toEqual([]);
    expect(read({ 'agents.allowed': ['a'] })).toEqual(['a']);
  });

  it('is listed for a UI with its type, value and the layer it came from', () => {
    const [info] = settingInfos({
      extensions: [AGENTS],
      values: { 'agents.allowed': ['a'] },
      sources: { 'agents.allowed': 'profile' },
    });

    expect(info).toMatchObject({
      name: 'agents.allowed',
      type: 'string-list',
      default: [],
      value: ['a'],
      source: 'profile',
    });
  });

  it('cannot be read as another type: the tag is checked against the declaration', () => {
    expect(() =>
      settingKey({ manifest: AGENTS.manifest, name: 'agents.allowed', type: 'string' }),
    ).toThrow(/declares the setting "agents.allowed" as a string-list, not a string/);
  });
});
