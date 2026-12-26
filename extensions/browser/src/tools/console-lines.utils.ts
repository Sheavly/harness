import type { ConsoleEntry } from '../driver/browser-driver.types.js';

/** One entry of the console as a line: what kind it is, and what it says. */
function lineOf(entry: ConsoleEntry): string {
  if (entry.kind === 'console') {
    return `[${entry.level}] ${entry.text}`;
  }

  if (entry.kind === 'error') {
    return `[uncaught error] ${entry.text}`;
  }

  const result = entry.status === null ? (entry.failure ?? 'failed') : String(entry.status);

  return `[request] ${entry.method} ${entry.url} -> ${result}`;
}

/**
 * The console as text, before it is cleaned: a line for each entry, and a first line that says how
 * many there are and how many older ones the ring let go. Everything but the words of that first
 * line is what the page wrote or what was done to the page, so the caller cleans and cuts it all.
 */
export function consoleText(params: { entries: readonly ConsoleEntry[]; dropped: number }): string {
  const { entries, dropped } = params;

  if (entries.length === 0 && dropped === 0) {
    return 'Nothing was logged, thrown or failed since the last read.';
  }

  const head = `${entries.length} entries since the last read${
    dropped > 0 ? `; ${dropped} earlier entries were dropped` : ''
  }.`;

  return [head, ...entries.map((entry) => lineOf(entry))].join('\n');
}
