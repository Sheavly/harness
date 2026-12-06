import { conformanceFixtures } from './conformance-fixtures.fake.js';

/**
 * The exact text of `conformance-fixtures.json`: the fixtures as JSON, two-space indented, with a
 * trailing newline (no formatter involved, so no dependency on one). The generator writes it and a
 * test compares the committed file with it byte for byte, so key order and formatting are held,
 * not only the data.
 */
export function conformanceFixturesJson(): string {
  return `${JSON.stringify(conformanceFixtures(), null, 2)}\n`;
}
