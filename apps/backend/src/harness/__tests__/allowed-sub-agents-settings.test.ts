import { describe, expect, it } from 'vitest';
import { settingInfo, useLayeredProject } from '../../testing/layered-settings.fake.js';

const layered = useLayeredProject();
const NAME = 'agents.allowed-sub-agents';

describe('agents.allowed-sub-agents through the backend harness', () => {
  it('is empty, from the default, when no layer sets it', async () => {
    const harness = await layered.open();

    expect(settingInfo(harness, NAME)).toMatchObject({
      type: 'string-list',
      value: [],
      source: 'default',
      scope: 'project',
      restricted: true,
      precedence: 'workspace',
    });
  });

  it('is set from the global and from the profile file, the profile’s list replacing the global one', async () => {
    const global = await layered.open({ global: { [NAME]: ['Opus 5.5', 'Sonnet 5.5'] } });
    const both = await layered.open({
      global: { [NAME]: ['Opus 5.5', 'Sonnet 5.5'] },
      profile: { [NAME]: ['Sonnet 5.5'] },
    });

    expect(settingInfo(global, NAME)).toMatchObject({
      value: ['Opus 5.5', 'Sonnet 5.5'],
      source: 'global',
    });
    expect(settingInfo(both, NAME)).toMatchObject({ value: ['Sonnet 5.5'], source: 'profile' });
  });

  it('is the workspace’s list, replacing the user’s, when the workspace is trusted', async () => {
    await layered.workspaceValues({ [NAME]: ['Haiku 5.5'] });

    const harness = await layered.open({
      global: { [NAME]: ['Opus 5.5'] },
      profile: { [NAME]: ['Sonnet 5.5'] },
      trustWorkspace: true,
    });

    expect(settingInfo(harness, NAME)).toMatchObject({ value: ['Haiku 5.5'], source: 'workspace' });
    expect(harness.ignoredSettings).toEqual([]);
  });

  it('is the user’s list, with the workspace’s reported as restricted, when the workspace is not trusted', async () => {
    await layered.workspaceValues({ [NAME]: ['Haiku 5.5'] });

    const harness = await layered.open({ global: { [NAME]: ['Opus 5.5'] } });

    expect(settingInfo(harness, NAME)).toMatchObject({ value: ['Opus 5.5'], source: 'global' });
    expect(harness.ignoredSettings).toEqual([
      { layer: 'workspace', name: NAME, file: layered.workspaceFile(), reason: 'restricted' },
    ]);
  });

  it('lets a trusted workspace widen the user’s list: its empty list is a value, and allows every model', async () => {
    await layered.workspaceValues({ [NAME]: [] });

    const harness = await layered.open({
      global: { [NAME]: ['Opus 5.5'] },
      trustWorkspace: true,
    });

    expect(settingInfo(harness, NAME)).toMatchObject({ value: [], source: 'workspace' });
  });

  it('is ignored from a workspace file that holds a string instead of a list, and reported', async () => {
    await layered.workspaceValues({ [NAME]: 'Haiku 5.5' });

    const harness = await layered.open({
      global: { [NAME]: ['Opus 5.5'] },
      trustWorkspace: true,
    });

    expect(settingInfo(harness, NAME)).toMatchObject({ value: ['Opus 5.5'], source: 'global' });
    expect(harness.ignoredSettings).toEqual([
      { layer: 'workspace', name: NAME, file: layered.workspaceFile(), reason: 'wrong-type' },
    ]);
  });

  it('fails the start for a string instead of a list in the user’s own file, naming the file', async () => {
    await expect(layered.open({ global: { [NAME]: 'Opus 5.5' } })).rejects.toThrow(
      /agents\.allowed-sub-agents.*settings\.json/,
    );
  });
});
