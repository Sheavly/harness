import { StoreError } from '@sheavly/core/errors/store.errors';
import { ConversationFormatError } from '@sheavly/core/errors/format.errors';
import type { FormatVersion, FormatStep, StepProgress } from '@sheavly/core/store/format.types';
import type { ConversationStore } from '@sheavly/core/store/store.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import {
  asStoreError,
  conversationFolder,
} from '../conversation-store/conversation-store.utils.js';
import { StorageFileError } from '../errors/storage.errors.js';
import { conversationFilesOf } from './conversation-files.helper.js';
import { FailedUpgradeMemory } from './failed-upgrade-memory.service.js';
import { DETECTION_RULES } from './format-chain.constants.js';
import { readUpgradeEvidence } from './upgrade-evidence.helper.js';
import { FORMAT_STEPS } from './format-steps.helper.js';
import { detectFormat } from './format-detect.utils.js';
import { readFormatEvidence } from './format-evidence.helper.js';
import { chainProblems, formatVersionOf } from './format-chain.utils.js';
import type {
  DetectionRule,
  FormatHook,
  FormatPoint,
  FormatProgress,
  FormatUpgrade,
  ReadFolder,
} from './format-upgrade.types.js';
import { readFormatVersion, writeFormatVersion } from './format-version.helper.js';

/** Which step is being run on which conversation, for the errors and the progress it reports. */
type Running = { id: ConversationId; folder: string; step: FormatStep };

/** What came of one step: its version moved, it had nothing to do yet, or an optional one failed. */
type StepResult = 'moved' | 'not_due' | 'skipped';

/**
 * Makes a conversation current: reads its version, refuses one newer than the steps lead to, and
 * runs the steps from its version up, in order. For each step the order is fixed: `run`, then
 * `verify`, and only then the version file moves to the step's target, so the stored version is
 * never ahead of the data; a conversation cut short anywhere is at the version it had, or at the
 * step's target with the step's work whole, and the next run goes on from there. A run that has
 * nothing to do writes nothing, not even a version file.
 *
 * It works on the raw `store` and never calls the decorated one, so an upgrade cannot start
 * another. One process serves a home, and a conversation is upgraded by one caller at a time (the
 * decorator shares one run per id); the runner takes no lock of its own.
 */
export class FormatRunner {
  readonly #store: ConversationStore;
  readonly #conversations: string;
  readonly #steps: readonly FormatStep[];
  readonly #latest: FormatVersion;
  readonly #hook: FormatHook | undefined;
  readonly #onProgress: ((progress: FormatProgress) => void) | undefined;
  readonly #rules: readonly DetectionRule[];
  readonly #readFolder: ReadFolder | undefined;
  readonly #failures = new FailedUpgradeMemory();
  /**
   * The conversations this process let through un-upgraded: a run that stopped at an optional
   * step that had nothing to do or failed answers `current: false`, and the caller goes on as the
   * raw store would, so a writer may hold the conversation's files from then on. A stuck step that
   * is not optional lets nothing through: the conversation is refused at once, so no writer exists. A step that rewrites such files (`FormatStep.rewritesWritableFiles`) is not asked
   * again about the conversation until the process restarts. One process serves a home, so no
   * other writer is a concern.
   */
  readonly #letThrough = new Set<ConversationId>();

  /**
   * `conversations` is the folder the conversations are kept in, one folder each, named by id.
   * `steps` is the chain (the shipped one when not given) and must be contiguous from 0
   * (`chainProblems`): a chain that is not is a bug and throws a `StoreError` here. `hook` and
   * `onProgress` are for tests and for the app's progress: counts only.
   */
  constructor(params: {
    store: ConversationStore;
    conversations: string;
    steps?: readonly FormatStep[];
    hook?: FormatHook;
    onProgress?: (progress: FormatProgress) => void;
    /** What places a conversation with no version file; the shipped rules when not given. */
    rules?: readonly DetectionRule[];
    /** How the evidence lists a folder; for a test that counts the listings. */
    readFolder?: ReadFolder;
  }) {
    const { steps = FORMAT_STEPS } = params;
    const problems = chainProblems(steps);

    if (problems.length > 0) {
      throw new StoreError({
        reason: 'failed',
        message: `The format steps are not a chain: ${problems.join('; ')}`,
      });
    }

    this.#store = params.store;
    this.#conversations = params.conversations;
    this.#steps = steps;
    this.#latest = formatVersionOf(steps);
    this.#hook = params.hook;
    this.#onProgress = params.onProgress;
    this.#rules = params.rules ?? DETECTION_RULES;
    this.#readFolder = params.readFolder;
  }

  /**
   * Brings conversation `id` to the latest version and says what it did. Rejects with a
   * `ConversationFormatError`: `newer_version` before anything is read but the version, so a
   * newer conversation is never touched; `unreadable_version_file` for a version file that cannot
   * be used; `upgrade_failed` or `step_check_failed` for a step, which leaves the conversation at
   * the version it had, and is answered again the same way, without the step run, while the
   * files the steps read are unchanged (see `FailedUpgradeMemory`). A step that has nothing to do
   * yet (`FormatStep.applies`) is `not_current` when the step is not optional (remembered like a
   * failure) and, when it is, stops the chain with `current: false` and writes nothing. Any other
   * `StoreError` is a listing that failed.
   */
  async makeCurrent(id: ConversationId): Promise<FormatUpgrade> {
    const folder = conversationFolder({ conversations: this.#conversations, id });
    const from = await this.#versionOf({ id, folder });

    if (from > this.#latest) throw newerVersion({ id, found: from, latest: this.#latest });

    for (const step of this.#steps.slice(from)) {
      // Not asked: a writer may hold this conversation's files (see `#letThrough`).
      if (step.rewritesWritableFiles && this.#letThrough.has(id)) {
        return { from, to: step.from, steps: step.from - from, current: false };
      }

      const result = await this.#attempt({ id, folder, step });

      if (result === 'skipped') {
        this.#letThrough.add(id);

        return { from, to: step.from, steps: step.from - from, current: false, skipped: step.name };
      }

      if (result === 'not_due') {
        this.#letThrough.add(id);

        return { from, to: step.from, steps: step.from - from, current: false };
      }
    }

    return { from, to: this.#latest, steps: this.#latest - from, current: true };
  }

  /** Forgets what is remembered of conversation `id` (a failed upgrade, a let-through), as when it is deleted. */
  forget(id: ConversationId): void {
    this.#failures.forget(id);
    this.#letThrough.delete(id);
  }

  /**
   * One step, answering `not_due` when it has nothing to do yet (nothing was written), `moved`
   * when it ran and moved the version, and `skipped` when an `optional` step failed (remembered
   * like any failure, the version left where it was). A step that failed is remembered with what its files looked
   * like before it ran, and answered with the same refusal while they look the same (see
   * `FailedUpgradeMemory`), so a damaged conversation is not read again at every access.
   */
  async #attempt(running: Running): Promise<StepResult> {
    const { id, folder, step } = running;
    const evidence = await this.#evidenceOf({ id, folder });
    const remembered = this.#failures.recall({ id, evidence });

    // An optional step's remembered failure is not a refusal: the conversation opens as it is.
    if (remembered) {
      if (step.optional) return 'skipped';
      throw remembered;
    }

    try {
      return await this.#applyIfDue(running);
    } catch (caughtError) {
      if (caughtError instanceof ConversationFormatError) {
        this.#failures.remember({ id, evidence, error: caughtError });
        if (step.optional) return 'skipped';
      }

      throw caughtError;
    }
  }

  async #evidenceOf(params: { id: ConversationId; folder: string }): Promise<string> {
    try {
      return await readUpgradeEvidence(params.folder);
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  /**
   * Asks a step that has `applies` whether it does, and applies it only when it does. A step that
   * does not apply but says its work is already there (`FormatStep.satisfied`) has the version moved
   * with no run and no check, as after a run; one whose input is missing is left, and the chain
   * stops.
   */
  async #applyIfDue(running: Running): Promise<StepResult> {
    const { step } = running;

    if (step.applies && !(await this.#asked({ running, question: 'applies' }))) {
      if (!step.satisfied || !(await this.#asked({ running, question: 'satisfied' }))) {
        // Only an optional step may leave the conversation below the latest version and open.
        if (!step.optional) throw notCurrent(running);

        return 'not_due';
      }

      await this.#moveVersion(running);

      return 'moved';
    }

    await this.#apply(running);

    return 'moved';
  }

  /** One of a step's questions about the conversation's files; a question that throws fails the step. */
  async #asked(params: { running: Running; question: 'applies' | 'satisfied' }): Promise<boolean> {
    const { running, question } = params;
    const { id, folder, step } = running;

    try {
      // Called as a member of the step, which may use `this`.
      return (
        (await step[question]?.(conversationFilesOf({ id, folder, store: this.#store }))) === true
      );
    } catch (caughtError) {
      throw upgradeFailed({ running, caughtError });
    }
  }

  /** The version in the file, else the form the detector judges the conversation to be in. */
  async #versionOf(params: { id: ConversationId; folder: string }): Promise<FormatVersion> {
    const { id, folder } = params;
    let stored: FormatVersion | undefined;

    try {
      stored = await readFormatVersion({ folder });
    } catch (caughtError) {
      if (caughtError instanceof StorageFileError) throw unreadableVersionFile({ id, caughtError });
      throw asStoreError(caughtError);
    }

    if (stored !== undefined) return stored;

    // With no rules the detector answers `latest` whatever the evidence is, so the folder is not listed.
    if (this.#rules.length === 0) return this.#latest;

    try {
      return detectFormat({
        evidence: await readFormatEvidence({
          folder,
          ...(this.#readFolder && { readFolder: this.#readFolder }),
        }),
        latest: this.#latest,
        rules: this.#rules,
      });
    } catch (caughtError) {
      throw asStoreError(caughtError);
    }
  }

  /** One step: its work, its check, then the version file; each failure is told as what it was. */
  async #apply(running: Running): Promise<void> {
    const { id, step } = running;

    if (!(await this.#runAndCheck(running))) {
      throw new ConversationFormatError({
        format: 'step_check_failed',
        message: `Conversation ${id} could not be upgraded from format ${String(step.from)} to ${String(step.to)}: the result did not pass its check, so it stays at format ${String(step.from)} and was not opened`,
      });
    }

    await this.#moveVersion(running);
  }

  /** Moves the version file to the step's target; the work it stands for is whole by now. */
  async #moveVersion(running: Running): Promise<void> {
    const { folder, step } = running;

    try {
      await this.#reach({ point: 'before_version', step });
      await writeFormatVersion({ folder, version: step.to });
      await this.#reach({ point: 'after_version', step });
    } catch (caughtError) {
      throw upgradeFailed({ running, caughtError });
    }
  }

  /** Runs the step on the conversation's files and asks it to check the result. */
  async #runAndCheck(running: Running): Promise<boolean> {
    const { id, folder, step } = running;
    const files = conversationFilesOf({ id, folder, store: this.#store });
    const tell = (progress: StepProgress) =>
      this.#onProgress?.({ id, from: step.from, to: step.to, ...progress });

    try {
      await this.#reach({ point: 'before_run', step });
      tell({ done: 0 });
      await step.run({ files, context: { id, progress: tell } });
      await this.#reach({ point: 'before_verify', step });

      return await step.verify(files);
    } catch (caughtError) {
      throw upgradeFailed({ running, caughtError });
    }
  }

  async #reach(params: { point: FormatPoint; step: FormatStep }): Promise<void> {
    await this.#hook?.({ point: params.point, step: params.step.name });
  }
}

/** The refusal of a conversation whose version is past what the steps lead to; nothing was touched. */
function newerVersion(params: {
  id: ConversationId;
  found: FormatVersion;
  latest: FormatVersion;
}): ConversationFormatError {
  const { id, found, latest } = params;

  return new ConversationFormatError({
    format: 'newer_version',
    message: `Conversation ${id} is stored in format ${String(found)}, newer than the format ${String(latest)} this program reads: update the program to open it. It was not changed`,
  });
}

/** The refusal of a conversation whose version file cannot be used; the file's error is the cause. */
function unreadableVersionFile(params: {
  id: ConversationId;
  caughtError: StorageFileError;
}): ConversationFormatError {
  return new ConversationFormatError({
    format: 'unreadable_version_file',
    message: `Conversation ${params.id} has a format.json that cannot be read, so it was not opened and nothing was changed: repair or remove that file`,
    cause: params.caughtError,
  });
}

/**
 * The refusal of a conversation a step that is not optional cannot run for: it has no input, or a
 * read it needs was refused. Steps before it may already have run, so nothing is promised of the
 * files; the line is content-free.
 */
function notCurrent(running: Running): ConversationFormatError {
  const { id, step } = running;

  return new ConversationFormatError({
    format: 'not_current',
    message: `Conversation ${id} is stuck at format ${String(step.from)}: step ${step.name} cannot run for it (it has no input, or a read was refused), so it was not opened; earlier steps may already have run; run \`sheavly conversations migrate\`, or fix the conversation and try again`,
  });
}

/** A step that threw: a format error already is one, anything else is what the step failed with. */
function upgradeFailed(params: {
  running: Running;
  caughtError: unknown;
}): ConversationFormatError {
  const { running, caughtError } = params;

  if (caughtError instanceof ConversationFormatError) return caughtError;

  const { id, step } = running;

  return new ConversationFormatError({
    format: 'upgrade_failed',
    message: `Conversation ${id} could not be upgraded from format ${String(step.from)} to ${String(step.to)}: it stays at format ${String(step.from)} and was not opened; the server log has the cause`,
    cause: caughtError,
  });
}
