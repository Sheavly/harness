import { createHash } from 'node:crypto';
import { contractDefinitions } from '../../contract/contract.utils.js';
import { sgrFixtures } from './sgr-fixtures.fake.js';
import { sgrHostileFixtures } from './sgr-hostile-fixtures.fake.js';
import { sgrInvisibleFixtures } from './sgr-invisible-fixtures.fake.js';
import { sgrStripFixtures } from './sgr-strip-fixtures.fake.js';
import { viewTextFixtures } from './view-text-all-fixtures.fake.js';

/** Orders two keys by UTF-16 code unit: no locale, so every host sorts the same way. */
function compareKeys(params: { left: string; right: string }): number {
  const { left, right } = params;

  if (left < right) return -1;

  return left > right ? 1 : 0;
}

/**
 * JSON with every object's keys sorted by code unit, so the same data writes the same text on
 * every host (no locale, no line endings: `JSON.stringify` writes none).
 */
function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;

  if (typeof value === 'object' && value !== null) {
    const entries = Object.entries(value).sort(([left], [right]) => compareKeys({ left, right }));

    return `{${entries.map(([key, field]) => `${JSON.stringify(key)}:${canonicalJson(field)}`).join(',')}}`;
  }

  return JSON.stringify(value) ?? 'null';
}

/** The SHA-256 (hex) of the canonical JSON of `parts`. */
export function fingerprintOf(parts: unknown): string {
  return createHash('sha256').update(canonicalJson(parts)).digest('hex');
}

/** The part of the generated contract that is the view module: every definition named `View…`. */
export function viewDefinitions(): Record<string, unknown> {
  const definitions = contractDefinitions('#/$defs/');

  return Object.fromEntries(
    Object.entries(definitions).filter(([name]) => name.startsWith('View')),
  );
}

/**
 * Fingerprints what a catalogue version defines: the JSON Schema of the view module, the expected
 * `viewText` of every fixture and the expected output of every SGR fixture. A change to a schema,
 * to the text rule or to the SGR rule (a rule change shows as a changed expectation) changes it.
 */
export function catalogueFingerprint(): string {
  return fingerprintOf({
    schema: viewDefinitions(),
    viewText: viewTextFixtures(),
    sgr: [
      ...sgrFixtures(),
      ...sgrHostileFixtures(),
      ...sgrInvisibleFixtures(),
      ...sgrStripFixtures(),
    ],
  });
}
