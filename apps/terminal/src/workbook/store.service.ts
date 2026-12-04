import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import { parseOrThrow } from '@sheavly/core/validation/validation.validator';
import { isMissingPath } from '@sheavly/runtime/errors/errors.utils';
import { DocumentFile } from '@sheavly/storage/document-file/document-file.service';
import { StorageFileError } from '@sheavly/storage/errors/storage.errors';
import { WorkbookNotFoundError, WorkbookStoreError } from '../errors/workbook.errors.js';
import {
  ATTACHMENTS_DIR,
  EMPTY_STATE,
  FAKE_ENV,
  PROMPTS_DIR,
  RUNS_DIR,
  STATE_FILE,
  WORKSPACES_DIR,
} from './workbook.constants.js';
import type {
  RunEvent,
  RunId,
  RunMeta,
  RunPaths,
  RunResult,
  StoredPrompt,
  WorkbookState,
} from './workbook.types.js';
import { isPlainName, runPaths } from './workbook.utils.js';
import {
  parsePromptFile,
  runEventSchema,
  runMetaSchema,
  runResultSchema,
  runIdSchema,
  savedMessagesSchema,
  stateSchema,
} from './workbook.validator.js';
import { finalAnswer, runReply } from './workbook.utils.js';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';

/**
 * The workbook folder: stored prompts (`prompts/`), fixture and run workspaces
 * (`workspaces/`), saved runs (`runs/`) and what it remembers between runs (`state.json`).
 * Everything read back from disk is validated.
 */
export class WorkbookStore {
  readonly promptsDir: string;
  readonly runsDir: string;
  readonly workspacesDir: string;
  /** The files stored prompts attach (`attachments:` front matter). */
  readonly attachmentsDir: string;
  readonly #stateFile: string;
  readonly #state: DocumentFile;

  constructor(readonly root: string) {
    this.promptsDir = path.join(root, PROMPTS_DIR);
    this.runsDir = path.join(root, RUNS_DIR);
    this.workspacesDir = path.join(root, WORKSPACES_DIR);
    this.attachmentsDir = path.join(root, ATTACHMENTS_DIR);
    this.#stateFile = path.join(root, STATE_FILE);
    this.#state = new DocumentFile({ file: this.#stateFile });
  }

  async prompts(): Promise<StoredPrompt[]> {
    const files = (await listIfThere(this.promptsDir)).filter((f) => f.endsWith('.md'));

    return Promise.all(files.sort().map((file) => this.prompt(file.replace(/\.md$/, ''))));
  }

  async prompt(name: string): Promise<StoredPrompt> {
    const file = path.join(this.promptsDir, `${plainName(name)}.md`);
    const source = await readIfThere(file);

    if (source === undefined) {
      throw new WorkbookNotFoundError({
        wanted: name,
        message: `No stored prompt "${name}" (looked for ${path.relative(process.cwd(), file)})`,
      });
    }

    return parsePromptFile({ name, source });
  }

  async state(): Promise<WorkbookState> {
    const raw = await readIfThere(this.#stateFile);

    if (raw === undefined) return { ...EMPTY_STATE, lastRunByPrompt: {} };

    return this.#parseState(parseJson({ file: this.#stateFile, raw }));
  }

  /**
   * Claims the next run number and its folder. The number is taken in a locked change of
   * `state.json` (`DocumentFile.update`: one at a time here and across processes), so two workbook
   * processes never get the same one. The run is not `last` yet: that is `finishRun`, so a run
   * that is cut short never becomes what `show` and `continue` default to.
   */
  async beginRun(params: { id: (number: number) => string }): Promise<RunPaths & { id: RunId }> {
    const claimed: { name?: string } = {};

    await this.#updateState((current) => {
      const state = this.#stateFrom(current);

      claimed.name = params.id(state.runCount + 1);

      return { ...state, runCount: state.runCount + 1 };
    });

    const id = runIdSchema.parse(claimed.name);
    const paths = runPaths({ runsDir: this.runsDir, id });

    await mkdir(paths.dir, { recursive: true });

    return { ...paths, id };
  }

  /** Remembers a run that ended (completed, failed or interrupted, with a result) as the latest. */
  async finishRun(params: { id: RunId; prompt: string }): Promise<void> {
    await this.#updateState((current) => {
      const state = this.#stateFrom(current);

      return {
        ...state,
        lastRun: params.id,
        lastRunByPrompt: { ...state.lastRunByPrompt, [params.prompt]: params.id },
      };
    });
  }

  /**
   * The workspace a run works in: a fresh copy of the prompt's fixture (or an empty folder), or,
   * with `keep`, the prompt's existing workspace from the last run, so work builds up. `fresh`
   * says which: only a fresh copy is just the committed fixture, safe to trust.
   */
  async workspace(params: {
    prompt: StoredPrompt | undefined;
    key: string;
    keep: boolean;
  }): Promise<{ dir: string; fresh: boolean }> {
    const { prompt, key, keep } = params;
    const dir = this.runWorkspaceDir(key);
    const exists = (await entriesIfThere(dir)) !== undefined;

    if (keep && exists) return { dir, fresh: false };

    await rm(dir, { recursive: true, force: true });

    if (prompt?.workspace) {
      await cp(path.join(this.workspacesDir, prompt.workspace), dir, { recursive: true });
    } else {
      await mkdir(dir, { recursive: true });
    }

    // A fake secret for the guards to protect. Written here, not stored: `.env*` files are
    // git-ignored, and a fixture that looks like it holds secrets shouldn't be committed.
    await writeFile(path.join(dir, '.env'), FAKE_ENV);

    return { dir, fresh: true };
  }

  /** Where runs of the prompt `key` work: kept between runs with `--keep`, else made fresh. */
  runWorkspaceDir(key: string): string {
    return path.join(this.workspacesDir, 'runs', plainName(key));
  }

  /** A run by id, or `last` / undefined for the latest. */
  async resolveRun(id: string | undefined): Promise<RunId> {
    if (id && id !== 'last') {
      const runs = await this.runIds();
      // `7` means run `0007-…`; otherwise a full id or any unique start of one.
      const number = /^\d+$/.test(id) ? `${id.padStart(4, '0')}-` : undefined;
      const match =
        runs.find((run) => run === id) ?? runs.find((run) => run.startsWith(number ?? id));

      if (!match) {
        throw new WorkbookNotFoundError({
          wanted: id,
          message: `No run "${id}". Runs: ${runs.slice(-5).join(', ') || 'none yet'}`,
        });
      }

      return match;
    }

    const { lastRun } = await this.state();

    if (!lastRun) {
      throw new WorkbookNotFoundError({
        wanted: 'last',
        message: 'No runs yet: start one with `npm run workbook -- run <prompt>`',
      });
    }

    // state.json is only a pointer: the run it names has to be one of the saved runs.
    if (!(await this.runIds()).includes(lastRun)) {
      throw new WorkbookNotFoundError({
        wanted: lastRun,
        message: `The last run "${lastRun}" in state.json isn't in runs/ (delete state.json to start over)`,
      });
    }

    return lastRun;
  }

  /** The saved runs, oldest first: the folders in `runs/`. */
  async runIds(): Promise<RunId[]> {
    return (await listIfThere(this.runsDir)).sort().map((id) => runIdSchema.parse(id));
  }

  async meta(id: RunId): Promise<RunMeta> {
    const file = this.#paths(id).meta;

    return parseStored({ file, raw: await readStored(file), schema: runMetaSchema });
  }

  /** The run's metadata, or undefined if it ended before `run.json` was written (a force quit). */
  async metaIfThere(id: RunId): Promise<RunMeta | undefined> {
    const file = this.#paths(id).meta;
    const raw = await readIfThere(file);

    return raw === undefined ? undefined : parseStored({ file, raw, schema: runMetaSchema });
  }

  /** The run's result, or undefined if it never finished (crashed or still running). */
  async result(id: RunId): Promise<RunResult | undefined> {
    const file = this.#paths(id).result;
    const raw = await readIfThere(file);

    return raw === undefined ? undefined : parseStored({ file, raw, schema: runResultSchema });
  }

  async events(id: RunId): Promise<RunEvent[]> {
    const file = this.#paths(id).events;
    const raw = (await readIfThere(file)) ?? ''; // none recorded yet

    // A `done` saved before runs went through the stream carries its messages too: the schema
    // reads past them, so every saved run reads the same.
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => parseStored({ file, raw: line, schema: runEventSchema }));
  }

  /** The main session's last reply, from the saved conversation; empty for an unfinished run. */
  async answer(id: RunId): Promise<string> {
    const file = this.#paths(id).messages;
    const raw = await readIfThere(file);

    if (raw === undefined) return '';

    return finalAnswer(parseStored({ file, raw, schema: savedMessagesSchema }));
  }

  /** Everything the main session replied during the run, for a check to read; empty if unfinished. */
  async runReply(id: RunId): Promise<string> {
    const file = this.#paths(id).messages;
    const raw = await readIfThere(file);

    if (raw === undefined) return '';

    return runReply(parseStored({ file, raw, schema: savedMessagesSchema }));
  }

  /** The run's final conversation, to continue from. */
  async messages(id: RunId): Promise<HistoryMessage[]> {
    const file = this.#paths(id).messages;
    const raw = await readIfThere(file);

    if (raw === undefined) {
      throw new WorkbookNotFoundError({
        wanted: id,
        message: `Run ${id} has no saved conversation (it didn't finish), so it can't be continued`,
      });
    }

    return parseStored({ file, raw, schema: savedMessagesSchema });
  }

  paths(id: RunId): RunPaths {
    return this.#paths(id);
  }

  #paths(id: RunId): RunPaths {
    return runPaths({ runsDir: this.runsDir, id });
  }

  /**
   * A locked change of `state.json`. A file that cannot be read fails with the workbook's own
   * error and its hint, as `state()` does, not with the storage layer's.
   */
  async #updateState(change: (current: unknown) => unknown): Promise<void> {
    try {
      await this.#state.update(change);
    } catch (caughtError) {
      if (!(caughtError instanceof StorageFileError)) throw caughtError;

      throw new WorkbookStoreError({
        file: this.#stateFile,
        cause: caughtError,
        reason: `unreadable (delete it to start over): ${caughtError.message}`,
      });
    }
  }

  /** The state a locked change starts from: what is stored, or the empty state before any run. */
  #stateFrom(current: unknown): WorkbookState {
    return current === undefined
      ? { ...EMPTY_STATE, lastRunByPrompt: {} }
      : this.#parseState(current);
  }

  #parseState(input: unknown): WorkbookState {
    const file = this.#stateFile;

    return parseOrThrow({
      schema: stateSchema,
      input,
      onInvalid: ({ details, error }) =>
        new WorkbookStoreError({
          file,
          cause: error,
          reason: `invalid (delete it to start over):\n${details}`,
        }),
    });
  }
}

/** `name`, if it is one file name (no `/`, `..` or leading dot), so a path built on it stays put. */
function plainName(name: string): string {
  if (isPlainName(name)) return name;

  throw new WorkbookNotFoundError({
    wanted: name,
    message: `"${name}" isn't a prompt name: use a file name from workbook/prompts/, without .md`,
  });
}

/** A workbook file's text, or undefined if it isn't there. Any other failure names the file. */
async function readIfThere(file: string): Promise<string | undefined> {
  try {
    return await readFile(file, 'utf8');
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return undefined;
    throw new WorkbookStoreError({ file, cause: caughtError });
  }
}

/** A file that has to be there (a run's meta.json): missing is as wrong as unreadable. */
async function readStored(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch (caughtError) {
    throw new WorkbookStoreError({ file, cause: caughtError });
  }
}

/** A folder's entries, or none if the folder doesn't exist yet. */
async function listIfThere(dir: string): Promise<string[]> {
  return (await entriesIfThere(dir)) ?? [];
}

/** A folder's entries, or undefined if it isn't there. Any other failure names the folder. */
async function entriesIfThere(dir: string): Promise<string[] | undefined> {
  try {
    return await readdir(dir);
  } catch (caughtError) {
    if (isMissingPath(caughtError)) return undefined;
    throw new WorkbookStoreError({ file: dir, cause: caughtError });
  }
}

/** JSON from a workbook file; bad JSON names the file. */
function parseJson(params: { file: string; raw: string }): unknown {
  const { file, raw } = params;

  try {
    return JSON.parse(raw);
  } catch (caughtError) {
    throw new WorkbookStoreError({ file, cause: caughtError });
  }
}

/** JSON validated against `schema`; either failure names the file. */
function parseStored<T>(params: { file: string; raw: string; schema: z.ZodType<T> }): T {
  const { file, raw, schema } = params;

  return parseOrThrow({
    schema,
    input: parseJson({ file, raw }),
    onInvalid: ({ details, error }) =>
      new WorkbookStoreError({ file, cause: error, reason: details }),
  });
}
