import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { QUALIFIED_NAME_PATTERN } from '@sheavly/protocol/extension/extension.constants';
import { SettingsFileError } from '../../errors/settings-file.errors.js';
import { useSettingsHome } from '../../testing/settings-file.fake.js';
import { BACKEND_SETTINGS } from '../backend-settings.constants.js';

/** A value no schema accepts and no message may repeat. */
const DISTINCTIVE = '987654321x';
const home = useSettingsHome();

const RUN_VALUES = [
  ['backend.max-turns', 12, 'maxTurns', 12],
  ['backend.max-idle-sub-agents', 4, 'maxIdleSubAgents', 4],
  ['backend.max-idle-sub-agents', 0, 'maxIdleSubAgents', 0],
  ['backend.idle-sub-agent-timeout-ms', 1, 'idleSubAgentTimeoutMs', 1],
  ['backend.idle-sub-agent-timeout-ms', 86_400_000, 'idleSubAgentTimeoutMs', 86_400_000],
  ['backend.summary', false, 'summary', false],
  ['backend.web-fetch', false, 'webFetch', false],
  ['backend.web-search', false, 'webSearch', false],
  ['backend.web-search-backends', 'tinyfish, exa', 'webSearchBackends', ['tinyfish', 'exa']],
  ['backend.context-window', 24_000, 'contextWindow', 24_000],
] as const;

const RUN_INVALID = [
  ['backend.max-turns', DISTINCTIVE],
  ['backend.max-turns', 0],
  ['backend.max-idle-sub-agents', DISTINCTIVE],
  ['backend.max-idle-sub-agents', -987_654_321],
  ['backend.idle-sub-agent-timeout-ms', DISTINCTIVE],
  ['backend.idle-sub-agent-timeout-ms', 98_765_432_100_000],
  ['backend.summary', DISTINCTIVE],
  ['backend.web-fetch', DISTINCTIVE],
  ['backend.web-search', 987_654_321],
  ['backend.web-search-backends', DISTINCTIVE],
  ['backend.web-search-backends', 987_654_321],
  ['backend.context-window', DISTINCTIVE],
  ['backend.context-window', true],
] as const;

describe('the backend’s run settings in the global settings file', () => {
  it.each(RUN_VALUES)('reads %s from the file', async (key, value, field, expected) => {
    await home.write({ [key]: value });

    expect((await home.read())[field]).toEqual(expected);
  });

  it('takes a number or a boolean as its text, and a string as it is', async () => {
    await home.write({ 'backend.max-turns': '7', 'backend.summary': 'false' });

    expect(await home.read()).toMatchObject({ maxTurns: 7, summary: false });
  });

  it('uses the defaults when there is no file', async () => {
    expect(await home.read()).toMatchObject({
      maxTurns: undefined,
      maxIdleSubAgents: 16,
      idleSubAgentTimeoutMs: 0,
      summary: true,
      webFetch: true,
      webSearch: true,
      contextWindow: undefined,
    });
  });

  it('leaves the names of other namespaces to the extensions', async () => {
    await home.write({ 'notes.max-lines': 3 });

    expect((await home.read()).maxTurns).toBeUndefined();
  });

  it('keeps every name in the grammar of an extension’s settings', () => {
    for (const { key } of BACKEND_SETTINGS) {
      expect(QUALIFIED_NAME_PATTERN.test(key), key).toBe(true);
    }
  });
});

describe('the order: the file, then the environment', () => {
  it('lets a value the environment sets win', async () => {
    await home.write({ 'backend.max-turns': 5 });

    expect((await home.read({ MAX_TURNS: '9' })).maxTurns).toBe(9);
  });

  it('lets the environment turn the cap on idle sub-agents off over a file that sets it', async () => {
    await home.write({ 'backend.max-idle-sub-agents': 8 });

    expect((await home.read({ MAX_IDLE_SUB_AGENTS: '0' })).maxIdleSubAgents).toBe(0);
  });

  it.each([[''], [undefined]])('does not let %j in the environment override', async (value) => {
    await home.write({ 'backend.max-turns': 5 });

    expect((await home.read({ MAX_TURNS: value })).maxTurns).toBe(5);
  });

  it('lets the environment replace a file value that would be invalid', async () => {
    await home.write({ 'backend.max-turns': DISTINCTIVE });

    expect((await home.read({ MAX_TURNS: '4' })).maxTurns).toBe(4);
  });

  it('keeps an invalid environment value’s own message, naming the variable', async () => {
    await home.write({ 'backend.max-turns': 5 });

    const caught = await home
      .read({ MAX_TURNS: 'many' })
      .catch((caughtError: unknown) => caughtError);

    expect(caught).not.toBeInstanceOf(SettingsFileError);
    expect(caught).toMatchObject({ issues: [{ path: ['MAX_TURNS'] }] });
  });
});

describe('a start with a global file that cannot be used', () => {
  it.each(RUN_INVALID)('fails naming the file and %s, never the value (%j)', (key, value) =>
    home.expectRefusal({ key, value, leak: '987654321' }),
  );

  it('fails for a backend name that is not a backend setting, naming it and the valid ones', async () => {
    await home.write({ 'backend.max-turn': 3 });

    const caught = await home.startFailure();

    expect(caught).toBeInstanceOf(SettingsFileError);
    expect(caught.message).toContain(home.file());
    expect(caught.message).toContain('backend.max-turn is not a backend setting');
    expect(caught.message).toContain('backend.max-turns');
  });

  it('fails for a file that is not valid JSON, naming it and not its text', async () => {
    await home.write(`{"settings": {"a.b": "${DISTINCTIVE}"`);

    const caught = await home.startFailure();

    expect(caught).toBeInstanceOf(SettingsFileError);
    expect(caught.message).toContain(path.basename(home.file()));
    expect(caught.message).not.toContain(DISTINCTIVE);
  });
});
