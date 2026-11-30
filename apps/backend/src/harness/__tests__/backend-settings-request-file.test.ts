import { describe, expect, it } from 'vitest';
import { useSettingsHome } from '../../testing/settings-file.fake.js';
import { REQUEST } from '../harness.constants.js';

/** A value no schema accepts and no message may repeat. */
const DISTINCTIVE = '987654321x';
const home = useSettingsHome();

const REQUEST_VALUES = [
  ['backend.model-response-timeout-ms', 45_000, 'responseTimeoutMs', 45_000],
  ['backend.model-retries', 2, 'retries', 2],
  ['backend.model-retry-delay-ms', 100, 'retryDelayMs', 100],
  ['backend.model-offline-timeout-ms', 600_000, 'offlineTimeoutMs', 600_000],
  [
    'backend.model-probe-urls',
    'https://probe.example/ping, http://10.0.0.1',
    'probeUrls',
    ['https://probe.example/ping', 'http://10.0.0.1'],
  ],
] as const;

const REQUEST_INVALID = [
  ['backend.model-response-timeout-ms', DISTINCTIVE],
  ['backend.model-response-timeout-ms', 0],
  ['backend.model-retries', DISTINCTIVE],
  ['backend.model-retries', 987_654_321],
  ['backend.model-retry-delay-ms', DISTINCTIVE],
  ['backend.model-offline-timeout-ms', DISTINCTIVE],
  ['backend.model-probe-urls', DISTINCTIVE],
  ['backend.model-probe-urls', 987_654_321],
] as const;

describe('the model request policy in the global settings file', () => {
  it.each(REQUEST_VALUES)('reads %s from the file', async (key, value, field, expected) => {
    await home.write({ [key]: value });

    expect((await home.read()).request[field]).toEqual(expected);
  });

  it('lets the environment override a value of the file, and an empty one not', async () => {
    await home.write({ 'backend.model-retries': 2 });

    expect((await home.read({ MODEL_RETRIES: '4' })).request.retries).toBe(4);
    expect((await home.read({ MODEL_RETRIES: '' })).request.retries).toBe(2);
  });

  it('keeps the defaults when the file sets none', async () => {
    await home.write({ 'backend.max-turns': 3 });

    expect((await home.read()).request).toEqual(REQUEST);
  });

  it.each(REQUEST_INVALID)(
    'fails a start naming the file and %s, not the value (%j)',
    (key, value) => home.expectRefusal({ key, value, leak: DISTINCTIVE.slice(0, 9) }),
  );
});
