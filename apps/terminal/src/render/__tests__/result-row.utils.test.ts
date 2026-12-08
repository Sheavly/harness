import { stripVTControlCharacters } from 'node:util';
import { visibleWidth } from '@earendil-works/pi-tui';
import { describe, expect, it } from 'vitest';
import { createChatLook } from '../chat-look.utils.js';

const row = (params: { ok: boolean; detail: string; columns: number }) =>
  stripVTControlCharacters(
    createChatLook({ columns: () => params.columns }).toolResult({
      ok: params.ok,
      label: '',
      detail: params.detail,
      seconds: '0.0s',
    }),
  ).split('\n');

describe('a step result row that wraps', () => {
  it('hangs its continuation under the text, never flush left, and keeps the seconds with it', () => {
    const rows = row({
      ok: false,
      detail: 'Tool read_file failed: File not found: src/missing.ts.',
      columns: 40,
    });

    expect(rows.length).toBeGreaterThan(2);

    for (const continuation of rows.slice(1, -1)) expect(continuation).toMatch(/^ {6}\S/);

    expect(rows.slice(0, -1).join('\n')).toContain('· 0.0s');
    expect(rows[0]).toMatch(/^ {2}⎿ ✗ Tool/);
  });

  it('is never wider than the screen, with wide characters, at widths 1 to 30', () => {
    for (const detail of ['中'.repeat(30), '😀 日本語 😀'.repeat(5), 'plain text here']) {
      for (let columns = 1; columns <= 30; columns += 1) {
        for (const text of row({ ok: false, detail, columns })) {
          expect(visibleWidth(text)).toBeLessThanOrEqual(columns);
        }
      }
    }
  });

  it('stays one row when it fits', () => {
    expect(row({ ok: true, detail: '443 chars', columns: 60 })).toEqual([
      '  ⎿ ✓ 443 chars · 0.0s',
      '',
    ]);
  });
});
