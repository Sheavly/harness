import type { z } from 'zod';
import type {
  AttachmentLabel,
  InlineAttachment,
} from '@sheavly/protocol/attachment/attachment.types';
import type { ModelEffort } from '@sheavly/protocol/model/model.types';
import type { RunConversionReason } from '../replay/legacy-stream/legacy-stream.types.js';
import type { RUN_FILES } from './workbook.constants.js';
import type {
  attachmentEntrySchema,
  captureReportSchema,
  promptFileSchema,
  runEventSchema,
  runIdSchema,
  runMetaSchema,
  runResultSchema,
  stateSchema,
} from './workbook.validator.js';

/** A stored prompt: its name (the file name) and what it says, plus optional settings. */
export type StoredPrompt = z.infer<typeof promptFileSchema> & { name: string };

/** One file a stored prompt attaches, as its front matter is read (`attachments`). */
export type PromptAttachment = z.infer<typeof attachmentEntrySchema>;

/** An attachment ready to send, with the label the transcript shows (never the bytes). */
export type LoadedAttachment = { input: InlineAttachment; label: AttachmentLabel };

export type RunId = z.infer<typeof runIdSchema>;

/** `run.json`: what a run was asked to do, written before it starts. */
export type RunMeta = z.infer<typeof runMetaSchema>;

/**
 * An event of `events.jsonl`: what the loop told, or what a check reads of a channel's entry. A
 * tool result the channel left out (too large to keep) says so with `omitted`, and has no content.
 */
export type RunEvent = z.infer<typeof runEventSchema>;

/** How complete a run's recording is: whether it settled, and what it read only in part or dropped. */
export type CaptureReport = z.infer<typeof captureReportSchema>;

/** `result.json`: how a run ended, written when it ends (also on failure). */
export type RunResult = z.infer<typeof runResultSchema>;

/** `state.json`: what the workbook remembers between runs. */
export type WorkbookState = z.infer<typeof stateSchema>;

/** One command line, parsed. */
export type Command =
  | {
      name: 'run';
      prompt: string;
      continueRun?: string | undefined;
      fresh: boolean;
      showModelCalls: boolean;
      trust: boolean;
      model?: string | undefined;
      /** The raw `--effort` word; checked by `workbookEffort`. */
      effort?: string | undefined;
    }
  | {
      name: 'ask';
      text: string;
      showModelCalls: boolean;
      trust: boolean;
      model?: string | undefined;
      /** The raw `--effort` word; checked by `workbookEffort`. */
      effort?: string | undefined;
    }
  | {
      name: 'continue';
      run?: string | undefined;
      text: string;
      showModelCalls: boolean;
      trust: boolean;
      model?: string | undefined;
      /** The raw `--effort` word; checked by `workbookEffort`. */
      effort?: string | undefined;
    }
  | {
      name: 'check';
      prompts: string[];
      all: boolean;
      approvedCommands: string[];
      model?: string | undefined;
      /** The raw `--effort` word; checked by `workbookEffort`. */
      effort?: string | undefined;
    }
  | { name: 'list' }
  | { name: 'show'; run?: string | undefined }
  | { name: 'step'; run?: string | undefined; from?: number | undefined }
  | { name: 'diff'; a: string; b: string }
  | { name: 'migrate'; runs: string[] }
  | { name: 'help' };

/** What happened to one run when its old stream was converted to channels. */
export type RunMigrationResult =
  | { outcome: 'converted'; entries: number }
  | { outcome: 'skipped'; reason: 'has_channels' | 'no_stream' }
  | { outcome: 'failed'; reason: RunConversionReason };

/** How many runs `migrate` converted, skipped and failed, and why each failure was. */
export type RunMigrationCounts = {
  converted: number;
  skipped: number;
  failed: number;
  /** The failures by their reason label, a closed list. */
  failedByReason: Record<string, number>;
};

/** Where a run's files go, resolved: its folder, and one path per file in `RUN_FILES`. */
export type RunPaths = Record<'dir' | keyof typeof RUN_FILES, string>;

/** Explicit check CLI authorization; the runner derives the workspace from its store, never here. */
export type CheckContext = { approvedCommands: readonly string[] };

/** What to run: a stored prompt, a one-off text, or a follow-up to an earlier run. */
export type RunRequest = {
  /** The prompt's name (stored), or `ask` / `continue` for one-offs. */
  name: string;
  text: string;
  stored?: StoredPrompt | undefined;
  /** Start from this run's conversation and workspace. */
  continues?: RunId | undefined;
  /** Reuse the prompt's last workspace instead of a fresh copy. */
  keep: boolean;
  showModelCalls: boolean;
  /** `--trust`: trust the workspace's `.sheavly/` hooks, whether or not it's a fresh fixture copy. */
  trust: boolean;
  /**
   * The model to run on, by id or name: `--model`, else `WORKBOOK_MODEL`, else the profile's own
   * choice. For this run only; it never changes the model the profile remembers.
   */
  model?: string | undefined;
  /**
   * The reasoning effort to run on: `--effort`, else `WORKBOOK_EFFORT`, else the one the profile
   * remembers for the model. For this run only; it is never remembered.
   */
  effort?: ModelEffort | undefined;
};
