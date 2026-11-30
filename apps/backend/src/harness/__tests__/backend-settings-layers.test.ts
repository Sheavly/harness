import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { openBackendRun } from '../../testing/backend-run.fake.js';
import { notes, settingInfo, useLayeredProject } from '../../testing/layered-settings.fake.js';
import {
  globalSettingsFile,
  profileSettingsFile,
  writeSettingsFile,
} from '../../testing/settings-file.fake.js';
import { readServedSettings } from '../served-settings.helper.js';
import { readUserSettingLayers } from '../setting-layers.helper.js';

const PROFILE = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30';
const layered = useLayeredProject();
const home = () => path.join(layered.base(), 'sheavly');
const env = () => ({ SHEAVLY_HOME: home() });

/** A run over the layers the user's files make, with the `notes` extension. */
async function startRun() {
  return openBackendRun({
    base: layered.project(),
    extensions: [notes],
    env: env(),
    trustStore: layered.trustStore(),
    settingLayers: await readUserSettingLayers({ env: env(), profile: PROFILE }),
  });
}

describe('the backend’s names in the user’s settings files, when a conversation starts', () => {
  it('start with a global file that holds them, which stay out of the layers', async () => {
    await writeSettingsFile({
      file: globalSettingsFile(home()),
      settings: { 'backend.max-turns': 3, 'notes.max-lines': 7 },
    });

    const harness = await startRun();

    expect(settingInfo(harness, 'notes.max-lines')).toMatchObject({ value: 7, source: 'global' });
    expect(harness.ignoredSettings).toEqual([]);
    expect((await readServedSettings({ env: env(), args: [] })).maxTurns).toBe(3);
  });

  it('start with a profile file that holds them, which never apply', async () => {
    await writeSettingsFile({
      file: profileSettingsFile({ home: home(), profile: PROFILE }),
      settings: { 'backend.max-turns': 3, 'notes.max-lines': 8 },
    });

    const harness = await startRun();

    expect(settingInfo(harness, 'notes.max-lines')).toMatchObject({ value: 8, source: 'profile' });
    expect(harness.ignoredSettings).toEqual([]);
    expect((await readServedSettings({ env: env(), args: [] })).maxTurns).toBeUndefined();
  });

  it('never take effect from the workspace’s file, and its value is not reported', async () => {
    await layered.workspaceValues({ 'backend.max-turns': 987_654 });

    const harness = await startRun();

    expect(harness.ignoredSettings).toEqual([
      {
        layer: 'workspace',
        name: 'backend.max-turns',
        file: layered.workspaceFile(),
        reason: 'not-declared',
      },
    ]);
    expect(JSON.stringify(harness.ignoredSettings)).not.toContain('987654');
    expect((await readServedSettings({ env: env(), args: [] })).maxTurns).toBeUndefined();
  });
});
