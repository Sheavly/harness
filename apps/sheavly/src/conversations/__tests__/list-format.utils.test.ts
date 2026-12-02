import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { listedConversation } from '../../testing/conversations-world.fake.js';
import { formatTime, newestFirst, renderJson, renderTable, toRow } from '../list-format.utils.js';

const A = 'aaaaaaaa-0000-4000-8000-000000000001';
const B = 'bbbbbbbb-0000-4000-8000-000000000002';
const C = 'cccccccc-0000-4000-8000-000000000003';
// 2023-11-14 22:13:20 UTC. The zone is fixed per test, so the expected text holds on any machine.
const NOON = 1_700_000_000_000;
const DAY = 86_400_000;
const zone = process.env.TZ;

beforeEach(() => {
  process.env.TZ = 'UTC';
});

afterEach(() => {
  if (zone === undefined) delete process.env.TZ;
  else process.env.TZ = zone;
});

describe('newestFirst', () => {
  it('orders by last activity, newest first, and ties by id', () => {
    const listed = [
      listedConversation({ id: B, at: 5_000 }),
      listedConversation({ id: C, at: 9_000 }),
      listedConversation({ id: A, at: 5_000 }),
    ];

    expect(newestFirst(listed).map(({ id }) => id)).toEqual([C, A, B]);
    expect(listed.map(({ id }) => id)).toEqual([B, C, A]);
  });
});

describe('formatTime', () => {
  it('is local, to the minute, with a 24-hour clock and no zone', () => {
    expect(formatTime(NOON)).toBe('2023-11-14 22:13');
    expect(formatTime(NOON + 10 * 60_000 + 2 * 3_600_000)).toBe('2023-11-15 00:23');

    process.env.TZ = 'Asia/Kolkata';

    expect(formatTime(NOON)).toBe('2023-11-15 03:43');
  });
});

describe('toRow', () => {
  it('marks a conversation the server lists as open as running, and any other as stored', () => {
    const states = (['open', 'closed', 'interrupted'] as const).map(
      (status) => toRow(listedConversation({ id: A, status })).state,
    );

    expect(states).toEqual(['running', 'stored', 'stored']);
  });
});

describe('renderTable', () => {
  it('says `no conversations` for an empty list, and nothing else', () => {
    expect(renderTable([])).toBe('no conversations\n');
  });

  it('prints a heading and a row each: short id, state, last active and title, aligned', () => {
    const rows = [
      toRow(listedConversation({ id: A, title: 'Fix the build', status: 'open', at: NOON })),
      toRow(listedConversation({ id: B, title: 'Older', at: NOON - DAY })),
    ];

    expect(renderTable(rows)).toBe(
      [
        'ID        STATE    LAST ACTIVE       TITLE',
        'aaaaaaaa  running  2023-11-14 22:13  Fix the build',
        'bbbbbbbb  stored   2023-11-13 22:13  Older',
        '',
      ].join('\n'),
    );
  });

  it('draws a hostile title as one escaped line, cut at 60 characters with an ellipsis', () => {
    const hostile = `x\u001b]0;pwned\u0007\n\u202Eevil ${'y'.repeat(100)}`;
    const table = renderTable([toRow(listedConversation({ id: A, title: hostile }))]);
    const [, row = '', ...rest] = table.split('\n');
    // The columns are two spaces apart and the escaped title squeezes its white space to one.
    const title = row.split('  ')[3] ?? '';

    expect(rest).toEqual(['']);
    expect(title).toContain('x\\u001b]0;pwned\\u0007 \\u202eevil ');
    expect(/[\p{Cc}\p{Cf}]/u.test(table.replaceAll('\n', ''))).toBe(false);
    expect(title.length).toBeLessThanOrEqual(60);
    expect(title.endsWith('…')).toBe(true);
  });
});

describe('renderJson', () => {
  it('prints an array on one line with the whole title, ids and times as the server keeps them', () => {
    const long = `${'long '.repeat(40)}end`;
    const rows = [
      toRow(listedConversation({ id: A, title: long, status: 'open', at: NOON })),
      toRow(listedConversation({ id: B, title: 'two', at: 7 })),
    ];
    const text = renderJson(rows);

    expect(text.endsWith(']\n')).toBe(true);
    expect(text.trimEnd()).not.toContain('\n');
    expect(JSON.parse(text)).toEqual([
      {
        id: A,
        title: long,
        state: 'running',
        workspace: '/work',
        profile: '22222222-2222-4222-8222-222222222222',
        startedAt: NOON,
        updatedAt: NOON,
      },
      {
        id: B,
        title: 'two',
        state: 'stored',
        workspace: '/work',
        profile: '22222222-2222-4222-8222-222222222222',
        startedAt: 7,
        updatedAt: 7,
      },
    ]);
  });

  it('carries a title with control characters as a JSON string and never as a raw one', () => {
    const text = renderJson([toRow(listedConversation({ id: A, title: 'a\u001b[1mb\u0007' }))]);

    expect(text).toContain('a\\u001b[1mb\\u0007');
    expect(text).not.toContain('\u001b');
    expect(JSON.parse(text)).toMatchObject([{ title: 'a\u001b[1mb\u0007' }]);
  });

  it('prints an empty array for no conversations', () => {
    expect(renderJson([])).toBe('[]\n');
  });
});
