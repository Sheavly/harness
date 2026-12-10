import { redactDiagnosticText } from '@sheavly/core/text/diagnostic-text.utils';
import type { HistoryRecord } from '@sheavly/protocol/history/history.types';
import {
  ACTIVITY_WITHHELD,
  MAX_ACTIVITY_CHARS,
  MAX_ACTIVITY_INPUT_DEPTH,
  MAX_ACTIVITY_INPUT_ITEMS,
  MAX_ACTIVITY_NAME_CHARS,
  MAX_ACTIVITY_SCAN_CHARS,
} from './nodes.constants.js';
import { activityEmptyNote, activityFooter, activityHeader } from './nodes.prompt.js';
import type { ActivityPage } from './nodes.types.js';
import { fenced, lineOf } from './nodes.utils.js';

/**
 * `text` as one escaped line of at most `max` characters. It was written by a model, a tool, a
 * command or a web page: only its first `MAX_ACTIVITY_SCAN_CHARS` are looked at, and credentials
 * are redacted before the cut, so a cut never leaves half of one, and the line cannot break out
 * of the block it sits in.
 */
function fieldOf(params: { text: string; max: number }): string {
  const scanned = params.text.slice(0, MAX_ACTIVITY_SCAN_CHARS);

  return lineOf({ text: redactDiagnosticText(scanned), max: params.max });
}

/** A piece of an entry (a reply, a result, a call's input) as the one line it may take. */
function pieceOf(text: string): string {
  return fieldOf({ text, max: MAX_ACTIVITY_CHARS });
}

/**
 * A call's input as the JSON line it shows. Every string in it, and every key, is redacted before
 * the input is written as JSON, not after: JSON escapes the quotes inside a string, and a
 * credential written as `API_KEY="…"` in a command would read as `API_KEY=\"…\"` and slip past the
 * patterns. A value under a key that names a secret is left out whatever it holds, since the
 * patterns cannot tell where such a value ends once it has a quote in it. Depth, items and the
 * length scanned are bounded, so the work is bounded by the stored input and no more.
 */
function inputLine(input: unknown): string {
  return pieceOf(JSON.stringify(redactedValue({ value: input ?? null, depth: 0 })));
}

/**
 * Whether a key of an input names a secret, by the names the redactor itself knows: the key written
 * as an assignment is one the redactor changes. Asking it keeps one list of names, not two.
 */
function namesSecret(key: string): boolean {
  const probe = `${key.slice(0, MAX_ACTIVITY_SCAN_CHARS)}=probe`;

  return redactDiagnosticText(probe) !== probe;
}

/**
 * `value` with each string and key in it scanned and redacted, the value of a secret-named key
 * withheld, and what is deeper or beyond the item cap left out.
 */
function redactedValue(params: { value: unknown; depth: number }): unknown {
  const { value, depth } = params;

  if (typeof value === 'string') {
    return redactDiagnosticText(value.slice(0, MAX_ACTIVITY_SCAN_CHARS));
  }

  if (typeof value !== 'object' || value === null) return value;

  if (depth >= MAX_ACTIVITY_INPUT_DEPTH) return '…';

  const below = (item: unknown) => redactedValue({ value: item, depth: depth + 1 });

  if (Array.isArray(value)) return value.slice(0, MAX_ACTIVITY_INPUT_ITEMS).map(below);

  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_ACTIVITY_INPUT_ITEMS)
      .map(([key, item]) => [
        redactDiagnosticText(key.slice(0, MAX_ACTIVITY_SCAN_CHARS)),
        namesSecret(key) ? ACTIVITY_WITHHELD : below(item),
      ]),
  );
}

/** The lines one entry shows: what was said, which calls were made, or what a call answered. */
function linesOf(record: HistoryRecord): string[] {
  const { seq, entry } = record;
  const at = `#${String(seq)}`;

  switch (entry.role) {
    case 'user':
      return [`${at} prompt: ${pieceOf(entry.content)}`];

    case 'assistant':
      return [
        ...(entry.content === '' ? [] : [`${at} reply: ${pieceOf(entry.content)}`]),
        ...entry.toolCalls.map(
          (call) =>
            `${at} call ${fieldOf({ text: call.name, max: MAX_ACTIVITY_NAME_CHARS })}: ${inputLine(call.input)}`,
        ),
      ];

    case 'tool':
      return [`${at} ${entry.isError ? 'error' : 'result'}: ${pieceOf(entry.content)}`];

    case 'summary':
      return [`${at} summary checkpoint`];

    case 'notice':
      return [`${at} notice`];
  }
}

/**
 * The activity section: the entries of `page` as lines under a header, between two lines of
 * dashes longer than any run in them, then where to carry on. `since` is what the call asked
 * after, for the words of an empty page. The first and last entry numbers come from the records,
 * so what the model is told to pass next is the entry it actually saw last.
 */
export function formatActivity(params: { page: ActivityPage; since: number | undefined }): string {
  const { page, since } = params;
  const first = page.records[0];
  const last = page.records.at(-1);

  if (!first || !last) return activityEmptyNote(since);

  const body = page.records.flatMap(linesOf).join('\n');

  return [
    activityHeader({ first: first.seq, last: last.seq }),
    fenced({ label: 'activity', body }),
    activityFooter({ last: last.seq, more: page.more }),
  ].join('\n');
}
