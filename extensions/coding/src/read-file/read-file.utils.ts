import type { FileRead, ShownLines } from './read-file.types.js';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import { splitLines } from '../files/files.utils.js';
import { pastEndPrompt, shownLinesPrompt } from './read-file.prompt.js';

/** A text file as lines, without the final empty "line" a trailing newline leaves. */
type Lines = { lines: string[]; endsWithNewline: boolean };

function toLines(text: string): Lines {
  return { lines: splitLines(text), endsWithNewline: text.endsWith('\n') };
}

/** The 1-based, inclusive range to show, clamped into the file; `notes` say what was adjusted. */
function resolveRange(params: {
  total: number;
  startLine?: number | undefined;
  endLine?: number | undefined;
  maxLines: number;
  tool: string;
}): { start: number; end: number; notes: string[] } {
  const { total, startLine, endLine, maxLines, tool } = params;
  const notes: string[] = [];
  const start = Math.max(1, Math.floor(startLine ?? 1));

  if (startLine !== undefined && start !== startLine) {
    notes.push(`startLine ${startLine} isn't a line number; started at ${start}.`);
  }

  let end = Math.min(total, Math.floor(endLine ?? total));

  if (endLine !== undefined && endLine < start) {
    notes.push(`endLine ${endLine} is before startLine ${start}; read from ${start} instead.`);
    end = total;
  }

  if (end - start + 1 > maxLines) {
    end = start + maxLines - 1;
    notes.push(`${tool} returns at most ${maxLines} lines per call.`);
  }

  return { start, end, notes };
}

/**
 * Keeps as many whole lines as fit in `maxChars` (cutting the first line itself if even it is
 * too long). Returns the kept lines and a note when anything was dropped.
 */
function capChars(params: { selected: string[]; start: number; maxChars: number; tool: string }): {
  kept: string[];
  /** The first line itself was cut, so the shown part doesn't end where a line ends. */
  cut?: boolean;
  note?: string;
} {
  const { selected, start, maxChars, tool } = params;

  if (selected.join('\n').length <= maxChars) return { kept: selected };

  const kept: string[] = [];
  let length = 0;

  for (const line of selected) {
    if (length + line.length + 1 > maxChars) break;
    kept.push(line);
    length += line.length + 1;
  }

  if (kept.length === 0) {
    return {
      kept: [(selected[0] ?? '').slice(0, maxChars)],
      cut: true,
      note: `line ${start} is longer than ${maxChars} characters; only its start is shown.`,
    };
  }

  return { kept, note: `${tool} returns at most ${maxChars} characters per call.` };
}

/**
 * Picks lines `startLine`–`endLine` (1-based, inclusive) of `text`, at most `maxLines` lines and
 * `maxChars` characters. Fails open: an out-of-range, reversed or oversized request never errors.
 * It returns what fits, plus a note saying exactly what was left out and how to read it, and
 * `lines`: the range it returned (`whole` when that is every line of an intact file). The notes
 * name `tool` (default `read_file`), the tool to call to read on.
 */
export function selectLines(params: {
  text: string;
  startLine?: number | undefined;
  endLine?: number | undefined;
  maxLines: number;
  maxChars: number;
  tool?: string;
}): { content: string; note?: string; lines: ShownLines } {
  const { text, startLine, endLine, maxLines, maxChars, tool } = params;
  const { lines, endsWithNewline } = toLines(text);

  return selectLinesFrom({
    // The same lines a stream collects: from the first one asked for, no more than can be shown.
    window: lines.slice(firstLine(startLine) - 1),
    total: lines.length,
    endsWithNewline,
    startLine,
    endLine,
    maxLines,
    maxChars,
    ...(tool !== undefined && { tool }),
  });
}

/** The 1-based line a read starts at: `startLine` rounded into range, 1 when it names none. */
export function firstLine(startLine: number | undefined): number {
  return Math.max(1, Math.floor(startLine ?? 1));
}

/**
 * `selectLines` for a file read as a stream: `window` holds the lines from `firstLine(startLine)`
 * on (at least as many as `maxLines` and `maxChars` can show, never fewer than the file has),
 * `total` is the file's line count and `endsWithNewline` says whether its last line ended in a
 * break. The result is the same as `selectLines` gives for the whole text.
 */
export function selectLinesFrom(params: {
  window: string[];
  total: number;
  endsWithNewline: boolean;
  startLine?: number | undefined;
  endLine?: number | undefined;
  maxLines: number;
  maxChars: number;
  tool?: string;
}): { content: string; note?: string; lines: ShownLines } {
  const { window, total, endsWithNewline, maxLines, maxChars, tool = 'read_file' } = params;

  if (total === 0) return { content: '', lines: { start: 0, end: 0, total: 0, whole: true } };

  const range = resolveRange({ ...params, total, maxLines, tool });
  const { start, notes } = range;

  if (start > total) {
    return {
      content: '',
      lines: { start, end: start - 1, total, whole: false },
      note: pastEndPrompt({ total, start }),
    };
  }

  const {
    kept,
    cut = false,
    note,
  } = capChars({
    selected: window.slice(0, range.end - start + 1),
    start,
    maxChars,
    tool,
  });

  if (note) notes.push(note);

  const end = start + kept.length - 1;
  const reachedEnd = end === total;
  // The rest of the file keeps its own ending; anything cut off ends at a line break.
  const ending = cut || !reachedEnd || endsWithNewline ? '\n' : '';
  const content = `${kept.join('\n')}${ending}`;

  const whole = start === 1 && reachedEnd && !cut;
  const shown: ShownLines = { start, end, total, whole };

  if (whole && notes.length === 0) return { content, lines: shown };

  return {
    content,
    lines: shown,
    note: shownLinesPrompt({ start, end, total, notes, reachedEnd, tool }),
  };
}

/** True if `artifact` is the read `read_file` returned. */
export function isFileRead(artifact: ToolArtifact): artifact is FileRead {
  return artifact.kind === 'file_read';
}
