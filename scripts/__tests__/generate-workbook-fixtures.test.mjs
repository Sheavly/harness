import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildFixtures,
  buildWorkspaceFixtures,
  FIXTURES_DIR,
  WORKSPACES_DIR,
} from '../generate-workbook-fixtures.mjs';

describe('the workbook attachment fixtures', () => {
  it('are what the generator writes: regenerate them when the script changes', () => {
    const built = buildFixtures();

    for (const [name, bytes] of Object.entries(built)) {
      const committed = readFileSync(path.join(FIXTURES_DIR, name));

      expect(
        committed.equals(bytes),
        `${name} differs from scripts/generate-workbook-fixtures.mjs`,
      ).toBe(true);
    }
  });

  it('are all generated: a file in the folder the script does not write is not reproducible', () => {
    const files = readdirSync(FIXTURES_DIR).filter((file) => file !== 'README.md');

    expect(files.sort()).toEqual(Object.keys(buildFixtures()).sort());
  });

  it('write the workspace files too, equal to the attachment of the same picture', () => {
    const built = buildWorkspaceFixtures();

    for (const [name, bytes] of Object.entries(built)) {
      const committed = readFileSync(path.join(WORKSPACES_DIR, name));

      expect(
        committed.equals(bytes),
        `workspaces/${name} differs from scripts/generate-workbook-fixtures.mjs`,
      ).toBe(true);
    }

    expect(built['attach-photo/shape.png'].equals(buildFixtures()['red-circle.png'])).toBe(true);
  });

  it('build the same bytes every time', () => {
    const first = buildFixtures();
    const second = buildFixtures();

    for (const [name, bytes] of Object.entries(first)) {
      expect(second[name].equals(bytes)).toBe(true);
    }
  });
});
