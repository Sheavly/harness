import path from 'node:path';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import type { ToolContext } from '@sheavly/core/tool/tool.types';
import type { FileChange, FileChangeVerb } from './files.types.js';
import type { ToolArtifact } from '@sheavly/protocol/event/event.types';
import type { SessionId } from '@sheavly/protocol/session/session.types';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';

const NO_SESSION = sessionIdSchema.parse('no-session');

/**
 * True for `.env`, `.env.local`, `.env.production`, ... (case-insensitive). Windows drops trailing
 * dots and spaces from a path component, so `.env ` names the same file there and is refused too.
 */
export function isEnvFile(filePath: string): boolean {
  const name = path.basename(filePath).replace(/[. ]+$/, '');

  return /^\.env(\..*)?$/i.test(name);
}

/** True if any part of `filePath` is `.git` (case-insensitive): `.git/config`, `sub/.git`. */
function isInGitDir(filePath: string): boolean {
  return filePath.split(/[\\/]/).some((part) => part.toLowerCase() === '.git');
}

/**
 * Throws if `relativePath` (relative to the workspace root) is in a `.git` folder or is a
 * `.git` file. Git config and hooks there can make the next `git status` run any program, and
 * its config can hold remote URLs or tokens. `action` names what was refused, e.g. "Writing".
 */
export function assertNotGitDir(params: {
  relativePath: string;
  requested: string;
  action: string;
}): void {
  const { relativePath, requested, action } = params;

  if (isInGitDir(relativePath)) {
    throw new ToolCallError({
      reason: 'forbidden',
      message:
        `${action} inside .git is not allowed (${requested}). Git config and hooks there can run ` +
        'programs, and its config can hold credentials.',
    });
  }
}

/**
 * Throws if `filePath` is a .env file; `requested` is what the model asked for, for the error.
 * `action` names what was refused, e.g. "Reading" or "Writing".
 */
export function assertNotEnvFile(params: {
  filePath: string;
  requested: string;
  action: string;
}): void {
  const { filePath, requested, action } = params;

  if (isEnvFile(filePath)) {
    throw new ToolCallError({
      reason: 'forbidden',
      message: `${action} .env files is not allowed (${requested}). They contain secrets.`,
    });
  }
}

/** How many times `search` occurs in `text` (non-overlapping). */
export function countOccurrences(params: { text: string; search: string }): number {
  const { text, search } = params;

  return search === '' ? 0 : text.split(search).length - 1;
}

/**
 * How many lines `text` has: a final newline ends its last line rather than starting another, so
 * `a\n` is 1 line and `a\n\n` is 2. `null` (no file) and the empty text have none. The terminal's
 * `countChanges` counts the same way.
 */
export function countLines(text: string | null): number {
  return text === null ? 0 : splitLines(text).length;
}

/**
 * The lines of `text`, the one place the rule "a final newline ends its last line rather than
 * starting another" is written for text held whole; `countLines` and `read_file` use it. The
 * empty text has none. A stream counts the same way as it reads (see `streamLines`).
 */
export function splitLines(text: string): string[] {
  if (text === '') return [];

  const lines = text.split('\n');

  if (text.endsWith('\n')) lines.pop();

  return lines;
}

/** A short summary of a change, for the model: e.g. "Edited src/a.ts (3 → 4 lines)". */
export function describeChange(params: {
  verb: FileChangeVerb;
  path: string;
  before: string | null;
  after: string | null;
}): string {
  const { verb, path: file, before, after } = params;

  return `${verb} ${file} (${countLines(before)} → ${countLines(after)} lines)`;
}

/** True if `artifact` is the file change a file tool returned. */
export function isFileChange(artifact: ToolArtifact): artifact is FileChange {
  return artifact.kind === 'file_change';
}

/**
 * Who a file tool's call is for, as `FileReads` names it: the session making the call, so the main
 * agent and each sub-agent are told apart. A call with no session (a tool run on its own) is the
 * only agent there is.
 */
export function agentOf(context: ToolContext): SessionId {
  return context.session?.id ?? NO_SESSION;
}
