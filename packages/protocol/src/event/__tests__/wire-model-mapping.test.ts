import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentEventBodySchema } from '../event.validator.js';

const DOCS = join(import.meta.dirname, '../../../docs');
const MAPPING = join(DOCS, 'wire-model-mapping.md');
const WIRE_MODEL = join(DOCS, 'wire-model.md');
const HEADING = 'Loop events';

/** The loop events the schema carries: the tags of its union of objects tagged by `type`. */
const TYPES = agentEventBodySchema.options.map((option) => option.shape.type.value);

/** The event types the mapping page's loop events table names in its first column, in `backticks`. */
function listedIn(page: string): string[] {
  const section = page.split(/^## /m).find((part) => part.startsWith(HEADING)) ?? '';

  return section
    .split('\n')
    .map((line) => /^\|\s*`([a-z_]+)`\s*\|/.exec(line)?.[1])
    .filter((name): name is string => name !== undefined);
}

describe('the wire-model mapping page', () => {
  it('lists every loop event type of the schema once, and no type it no longer has (add or remove the row)', async () => {
    const page = await readFile(MAPPING, 'utf8');

    expect(listedIn(page).toSorted()).toEqual(TYPES.toSorted());
  });

  it('says how many loop events it maps in its heading and in the wire model page (update the counts)', async () => {
    const mapping = await readFile(MAPPING, 'utf8');
    const wireModel = await readFile(WIRE_MODEL, 'utf8');
    const stated = new RegExp(`^## ${HEADING} \\([^)]*?(\\d+)\\)`, 'm').exec(mapping)?.[1];

    expect(stated).toBe(String(TYPES.length));
    expect(wireModel).toContain(`${String(TYPES.length)} loop events`);
  });
});
