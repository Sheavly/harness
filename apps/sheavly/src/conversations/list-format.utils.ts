import {
  EMPTY_LIST,
  LIST_HEADINGS,
  RUNNING_STATE,
  STORED_STATE,
  TITLE_COLUMN_MAX,
} from './conversations.constants.js';
import type { ConversationRow, ListedConversation } from './conversations.types.js';
import { escapeLine } from './escape-line.utils.js';
import { shortId } from './short-id.utils.js';

/** The conversations, newest activity first; two with the same time are ordered by id. */
export function newestFirst(conversations: readonly ListedConversation[]): ListedConversation[] {
  return [...conversations].sort(
    (a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id, 'en'),
  );
}

/**
 * What `list` knows of one conversation. The server lists a live conversation as `open`; a
 * conversation it lists as open that no live one owns it already reports `interrupted`, so
 * `open` is exactly the conversations running now.
 */
export function toRow(conversation: ListedConversation): ConversationRow {
  return {
    id: conversation.id,
    title: conversation.title,
    state: conversation.status === 'open' ? RUNNING_STATE : STORED_STATE,
    workspace: conversation.workspace,
    profile: conversation.profile,
    startedAt: conversation.startedAt,
    updatedAt: conversation.updatedAt,
  };
}

/**
 * A time as local `2026-12-01 14:32`: minutes, no zone, 24 hours. Swedish formatting is that
 * shape, whatever the user's own locale, so the column reads the same everywhere.
 */
export function formatTime(epochMs: number): string {
  return new Intl.DateTimeFormat('sv-SE', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(epochMs);
}

/**
 * The table `list` prints: a heading and a row each, the title last and drawn as data (one line,
 * escaped, cut at `TITLE_COLUMN_MAX`). Nothing at all but `no conversations` for an empty list.
 */
export function renderTable(rows: readonly ConversationRow[]): string {
  if (rows.length === 0) return `${EMPTY_LIST}\n`;

  const cells = [
    LIST_HEADINGS,
    ...rows.map((row) => [
      shortId(row.id),
      row.state,
      formatTime(row.updatedAt),
      escapeLine({ text: row.title, max: TITLE_COLUMN_MAX }),
    ]),
  ];
  // Every column but the last (the title) is as wide as its widest cell.
  const widths = LIST_HEADINGS.map((_heading, column) =>
    Math.max(...cells.map((line) => line[column]?.length ?? 0)),
  );
  const lines = cells.map((line) =>
    line
      .map((cell, column) => (column === line.length - 1 ? cell : cell.padEnd(widths[column] ?? 0)))
      .join('  '),
  );

  return `${lines.join('\n')}\n`;
}

/** The rows as one line of JSON, an array: the whole title, no colour, no table. */
export function renderJson(rows: readonly ConversationRow[]): string {
  return `${JSON.stringify(rows)}\n`;
}
