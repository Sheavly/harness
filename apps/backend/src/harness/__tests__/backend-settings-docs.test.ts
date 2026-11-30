import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKEND_SETTINGS } from '../backend-settings.constants.js';

const SERVE_DOC = path.join(import.meta.dirname, '..', '..', '..', 'docs', 'serve.md');

const SECTION = '## Settings in the global settings file';
const ENVIRONMENT_ONLY = 'These stay environment-only';

/** The lines of a section of the guide, up to the next section. */
async function sectionOf(heading: string): Promise<string[]> {
  const lines = (await readFile(SERVE_DOC, 'utf8')).split('\n');
  const start = lines.indexOf(heading);
  const end = lines.findIndex((line, index) => index > start && line.startsWith('## '));

  return start === -1 ? [] : lines.slice(start + 1, end === -1 ? undefined : end);
}

const fileSettingsSection = () => sectionOf(SECTION);

describe('the backend guide on the settings file', () => {
  it('has the section on the settings file', async () => {
    expect((await fileSettingsSection()).length).toBeGreaterThan(0);
  });

  it('accounts for every variable of its settings table: a file setting, or listed as environment only', async () => {
    const variables = (await sectionOf('## Settings')).flatMap((line) => {
      const name = /^\| `([A-Z][A-Z0-9_]+)`/.exec(line)?.[1];

      return name === undefined ? [] : [name];
    });
    const fileSettings = new Set<string>(BACKEND_SETTINGS.map(({ env }) => env));
    const environmentOnly =
      (await fileSettingsSection()).join('\n').split(ENVIRONMENT_ONLY)[1] ?? '';

    expect(variables.length).toBeGreaterThan(0);

    for (const name of variables.filter((variable) => !fileSettings.has(variable))) {
      expect(
        environmentOnly,
        `${name} is neither a file setting nor listed as environment only`,
      ).toContain(`\`${name}\``);
    }
  });

  it.each(BACKEND_SETTINGS)(
    'has a row of its table that pairs $key with the variable $env it overrides',
    async (setting) => {
      const row = (await fileSettingsSection()).find((line) => line.includes(`\`${setting.key}\``));

      expect(row).toBeDefined();
      expect(row).toContain(`\`${setting.env}\``);
    },
  );
});
