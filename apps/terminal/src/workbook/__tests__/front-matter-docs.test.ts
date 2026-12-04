import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { promptFileSchema } from '../workbook.validator.js';

const DOC = readFileSync(path.resolve(import.meta.dirname, '../../../docs/workbook.md'), 'utf8');
// `text` is the prompt's body, not a front matter key.
const keys = Object.keys(promptFileSchema.shape).filter((key) => key !== 'text');

describe('the workbook doc', () => {
  it.each(keys)('documents the front matter key `%s` of a stored prompt', (key) => {
    expect(DOC).toMatch(new RegExp(`^${key}:|\`${key}\``, 'm'));
  });
});
