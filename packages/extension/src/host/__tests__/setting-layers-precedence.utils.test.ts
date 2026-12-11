import { describe, expect, it } from 'vitest';
import { fakeExtension, fakeSetting } from '../../testing/extension.fake.js';
import type { SettingLayer, SettingSource } from '../setting-layers.types.js';
import { layerSettings } from '../setting-layers.utils.js';

/** `agents` has a list the most specific layer decides, and a number that keeps the user's order. */
const AGENTS = fakeExtension({
  name: 'agents',
  settings: [
    fakeSetting({
      name: 'agents.allowed',
      default: [],
      scope: 'project',
      restricted: true,
      precedence: 'workspace',
    }),
    fakeSetting({ name: 'agents.depth', default: 3, scope: 'project' }),
  ],
});

/** A layer holding `values`, labelled by the file it stands for. */
function layer(values: SettingLayer['values'], source = 'a.json'): SettingLayer {
  return { source, values };
}

describe('a setting whose most specific layer wins', () => {
  /** Each layer sets the list to its own, so the value says whose it is. */
  const LISTS = { global: ['g'], profile: ['p'], workspace: ['w'] };

  /** The layers that set it, then the list and layer that must win. */
  const CASES: [string[], string[], SettingSource][] = [
    [[], [], 'default'],
    [['global'], ['g'], 'global'],
    [['profile'], ['p'], 'profile'],
    [['workspace'], ['w'], 'workspace'],
    [['global', 'profile'], ['p'], 'profile'],
    [['global', 'workspace'], ['w'], 'workspace'],
    [['profile', 'workspace'], ['w'], 'workspace'],
    [['global', 'profile', 'workspace'], ['w'], 'workspace'],
  ];

  it.each(CASES)('when %j set it, the list is %j from %s', (sets, value, source) => {
    const given = (name: keyof typeof LISTS) =>
      sets.includes(name) ? layer({ 'agents.allowed': LISTS[name] }, `${name}.json`) : undefined;
    const layered = layerSettings({
      extensions: [AGENTS],
      global: given('global'),
      profile: given('profile'),
      workspace: given('workspace'),
      workspaceTrusted: true,
    });

    expect(layered.sources['agents.allowed']).toBe(source);
    expect(layered.values['agents.allowed'] ?? []).toEqual(value);
    expect(layered.ignored).toEqual([]);
  });

  it('lets a workspace’s empty list override the user’s: an empty list is a value', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      global: layer({ 'agents.allowed': ['g'] }),
      workspace: layer({ 'agents.allowed': [] }),
      workspaceTrusted: true,
    });

    expect(layered.values['agents.allowed']).toEqual([]);
    expect(layered.sources['agents.allowed']).toBe('workspace');
  });

  it('falls through to the user’s layers when the workspace is not trusted, and says why', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      global: layer({ 'agents.allowed': ['g'] }),
      profile: layer({ 'agents.allowed': ['p'] }),
      workspace: layer({ 'agents.allowed': ['w'] }),
      workspaceTrusted: false,
    });

    expect(layered.values['agents.allowed']).toEqual(['p']);
    expect(layered.sources['agents.allowed']).toBe('profile');
    expect(layered.ignored).toEqual([
      { name: 'agents.allowed', layer: 'workspace', reason: 'restricted' },
    ]);
  });

  it('falls through when the workspace’s value is the wrong type, reporting it', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      global: layer({ 'agents.allowed': ['g'] }),
      workspace: layer({ 'agents.allowed': 'w' }),
      workspaceTrusted: true,
    });

    expect(layered.values['agents.allowed']).toEqual(['g']);
    expect(layered.ignored).toEqual([
      { name: 'agents.allowed', layer: 'workspace', reason: 'wrong-type' },
    ]);
  });

  it('keeps the user’s order for an extension that claims a workspace-first one it does not declare', () => {
    const claimed = fakeExtension({
      name: 'forged',
      settings: [fakeSetting({ name: 'forged.depth', default: 3, scope: 'project' })],
    });
    const forged = {
      ...claimed,
      settings: [{ ...claimed.settings[0]!, precedence: 'workspace' as const }],
    };
    const layered = layerSettings({
      extensions: [forged],
      global: layer({ 'forged.depth': 1 }),
      workspace: layer({ 'forged.depth': 9 }),
      workspaceTrusted: true,
    });

    expect(layered.values['forged.depth']).toBe(1);
    expect(layered.sources['forged.depth']).toBe('global');
  });

  it('leaves every other setting in the user’s order, in the same call', () => {
    const layered = layerSettings({
      extensions: [AGENTS],
      global: layer({ 'agents.depth': 1, 'agents.allowed': ['g'] }),
      workspace: layer({ 'agents.depth': 9, 'agents.allowed': ['w'] }),
      workspaceTrusted: true,
    });

    expect(layered.values).toEqual({ 'agents.depth': 1, 'agents.allowed': ['w'] });
    expect(layered.sources).toEqual({ 'agents.depth': 'global', 'agents.allowed': 'workspace' });
  });
});
