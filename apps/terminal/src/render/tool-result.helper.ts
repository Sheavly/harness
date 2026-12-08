import { isFileChange } from '@sheavly/coding/files/files.utils';
import { isFileRead } from '@sheavly/coding/read-file/read-file.utils';
import type { FileRead } from '@sheavly/coding/read-file/read-file.types';
import type { EntryEvent, ToolArtifact } from '@sheavly/protocol/event/event.types';
import { readToolOutcome } from '@sheavly/protocol/tool-outcome/tool-outcome.utils';
import type { ChangeLog } from '../changes/change-log.service.js';
import type { FailureLog } from '../failures/failure-log.service.js';
import { failedStatus, withoutCommandHeader } from '../outputs/command-outcome.utils.js';
import { withoutOutputReference } from '../outputs/output-reference.utils.js';
import type { StepOutputLog } from '../outputs/step-output-log.service.js';
import { stepPreview } from '../outputs/step-preview.utils.js';
import type { ApprovalWaits } from './approval-waits.service.js';
import type { Look, ToolResultLines } from './render.types.js';
import {
  commandInput,
  commandOf,
  describeRead,
  firstLine,
  ownLine,
  seconds,
  toolTitle,
} from './render.utils.js';
import { plainTerminalText } from './terminal-text.utils.js';

/**
 * The lines a finished tool call is drawn as, in order: its result, then the file change or the
 * collapsed failure under it. Keeps the change or failure in its log when it has one, so it can
 * be expanded later, and says which of the two the newest collapsed line stands for. `label` is
 * the step's title when the look does not pair steps. A result that is not a tool message has no
 * lines.
 */
export function drawToolResult(params: {
  event: Extract<EntryEvent, { type: 'tool_result' }>;
  look: Look;
  label: string;
  changes: ChangeLog;
  failures: FailureLog;
  outputs: StepOutputLog;
  waits: ApprovalWaits;
}): ToolResultLines {
  const { event, look, label, changes, failures, outputs, waits } = params;
  const { message, description, artifacts = [] } = event;
  // What the step took without the time the user spent answering its approval.
  const durationMs = Math.max(event.durationMs - waits.take(event.call.id), 0);

  if (message.role !== 'tool') return { lines: [], latest: undefined };

  const change = artifacts.find(isFileChange);
  const read = artifacts.find(isFileRead);
  // A file tool's own line ("Edited a.ts (1 → 2 lines)"). A hook can append a long report to the
  // result for the model; the terminal shows the tool's line and how much more there is, and the
  // diff follows below.
  const summary = change ? ownLine(message.content) : `${message.content.length} chars`;
  // How a command ended comes from the outcome the harness attached, never from its output. Only a
  // look that marks it draws the failure; the plain log keeps its line as it was.
  const outcome = readToolOutcome(artifacts);
  const failed = look.marksFailedCommands ? failedStatus(outcome) : undefined;
  const detail = message.isError
    ? firstLine(message.content)
    : resultDetail({ read, summary, failed });
  const result = look.toolResult({
    ok: !message.isError && failed === undefined,
    label,
    detail: plainTerminalText(detail),
    seconds: seconds(durationMs),
  });

  const command = commandOf(event.call);
  const title = command ? `${toolTitle(description)}  $ ${command}` : toolTitle(description);

  if (message.isError) {
    // Keeps a failed step's message when it says more than its line, and shows it collapsed.
    const failure = failures.keep({ title, content: message.content });

    return failure
      ? { lines: [result, look.failure(failure)], latest: 'failure' }
      : { lines: [result], latest: undefined };
  }

  const edit = change && changes.keep(change);

  if (edit) return { lines: [result, look.fileChange(edit)], latest: 'change' };

  // What the step printed, bounded; the whole of it is kept when the preview leaves lines out. The
  // reference the harness writes for the model under a command is not part of what it printed.
  const runsCommand = command !== undefined;
  const withoutReference = withoutOutputReference({
    content: message.content,
    runsCommand,
    outcome,
  });
  // A failed command's row already says how it ended and its title what it ran, so the two lines
  // the harness wrote first for that are not printed again.
  const printed =
    failed === undefined
      ? withoutReference
      : withoutCommandHeader({
          content: withoutReference,
          command: commandInput(event.call),
          outcome,
        });
  const shown = drawOutput({ look, outputs, title, printed, artifacts, runsCommand });

  // A failed command is listed in `/errors` whatever it printed, its end first, because its row
  // says it failed. What it printed is under its row (with its own marker when cut), so nothing
  // points at the entry: the number is in the list.
  if (failed !== undefined) {
    failures.keep({ title, content: `${failed}\n${printed}`, always: true });
  }

  return { lines: [result, ...shown.lines], latest: shown.latest };
}

/** The result of a successful read, or the step's summary; a failed command leads with how it ended. */
function resultDetail(params: {
  read: FileRead | undefined;
  summary: string;
  failed: string | undefined;
}): string {
  const { read, summary, failed } = params;

  if (failed !== undefined) return `${failed} · ${summary}`;

  return (read && describeRead(read)) ?? summary;
}

/** What the step printed under its result, and the number its full output is kept under if cut. */
function drawOutput(params: {
  look: Look;
  outputs: StepOutputLog;
  title: string;
  printed: string;
  artifacts: readonly ToolArtifact[];
  runsCommand: boolean;
}): ToolResultLines {
  const { look, outputs, title, printed, artifacts, runsCommand } = params;
  const preview = look.previewsOutput && stepPreview({ content: printed, artifacts, runsCommand });

  if (!preview) return { lines: [], latest: undefined };

  const number =
    preview.hidden > 0
      ? outputs.keep({
          title,
          content: printed,
          lines: preview.rows.length + preview.hidden,
          ...(preview.source && { source: preview.source }),
        }).number
      : undefined;

  return {
    lines: [look.output({ ...preview, number })],
    latest: number === undefined ? undefined : 'output',
  };
}
