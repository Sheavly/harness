// Writes the conformance fixtures as JSON, for a UI that is not TypeScript
// (`npm run fixtures -w @sheavly/ui-runtime`). `conformance-fixtures.json` is checked against the
// code by a test, so rerun this after changing a fixture.
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const { conformanceFixturesJson } = await import('./src/testing/conformance-json.fake.ts');
const file = join(import.meta.dirname, 'conformance-fixtures.json');

await writeFile(file, conformanceFixturesJson());
