import type { ApprovalRequest } from '@sheavly/protocol/approval/approval.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import {
  MAX_SHOWN_COMMAND_CHARS,
  MAX_SHOWN_CONCERN_CHARS,
  MAX_SHOWN_CONCERNS,
  MAX_SHOWN_KEEPS,
} from './presenters.constants.js';
import type { ApprovalDetails } from './presenters.types.js';
import { shownLine, shownNotes, shownText } from './shown-text.utils.js';

/** A warning line under what it belongs to: something was escaped. */
const warning = (content: string) => ui.text({ content, tone: 'warning', size: 'small' });

/** A danger line: something was cut or left out, so what runs the command is withheld. */
const danger = (content: string) => ui.text({ content, tone: 'danger', size: 'small' });

/** The command exactly as it will run, with what was escaped or cut said beside it. */
function commandParts(command: string): ApprovalDetails {
  const shown = shownText({ text: command, maxChars: MAX_SHOWN_COMMAND_CHARS, multiline: true });
  const notes = shownNotes({ shown, what: 'command' }).map(warning);
  const refusal = shown.cut
    ? [danger('This command is longer than can be shown here, so it cannot be approved from here.')]
    : [];

  return {
    parts: [ui.code({ id: 'command', text: shown.text }), ...notes, ...refusal],
    complete: !shown.cut,
  };
}

/** The concerns as warning lines; those past the bound are counted, and a cut line is not complete. */
function concernParts(concerns: ApprovalRequest['concerns']): ApprovalDetails {
  const lines = concerns.slice(0, MAX_SHOWN_CONCERNS).map((concern) => {
    const argument = shownLine({ text: concern.argument, maxChars: MAX_SHOWN_CONCERN_CHARS });
    const reason = shownLine({ text: concern.reason, maxChars: MAX_SHOWN_CONCERN_CHARS });

    return { text: `${argument.text}: ${reason.text}`, complete: !argument.cut && !reason.cut };
  });
  const left = concerns.length - lines.length;
  const complete = left === 0 && lines.every((line) => line.complete);

  if (concerns.length === 0) return { parts: [], complete };

  return {
    parts: [
      ui.list(...lines.map((line) => ui.text({ content: line.text, tone: 'warning' }))),
      ...(left > 0 ? [danger(`${String(left)} more concerns are not shown.`)] : []),
      ...(lines.some((line) => !line.complete) ? [danger('A concern is cut.')] : []),
    ],
    complete,
  };
}

/** What a session or permanent grant would keep, one line each. */
function keepsParts(keeps: ApprovalRequest['keeps']): ApprovalDetails {
  if (keeps === undefined || keeps.length === 0) return { parts: [], complete: true };

  const lines = keeps.slice(0, MAX_SHOWN_KEEPS).map((entry) => ({
    shown: shownLine({ text: entry, maxChars: MAX_SHOWN_CONCERN_CHARS }),
  }));
  const left = keeps.length - lines.length;

  return {
    parts: [
      ui.kv({ items: lines.map(({ shown }) => ({ label: 'Keeps', value: shown.text })) }),
      ...(left > 0 ? [danger(`${String(left)} more grants are not shown.`)] : []),
    ],
    complete: left === 0 && lines.every(({ shown }) => !shown.cut),
  };
}

/** The request as the user must read it before answering: the command, then why it needs asking, then what a grant keeps. */
export function approvalDetails(request: ApprovalRequest): ApprovalDetails {
  const command = commandParts(request.command);
  const concerns = concernParts(request.concerns);
  const keeps = keepsParts(request.keeps);

  return {
    parts: [...command.parts, ...concerns.parts, ...keeps.parts],
    complete: command.complete && concerns.complete && keeps.complete,
  };
}
