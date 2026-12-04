import type {
  ProviderMessage,
  ResolvedAttachment,
} from '@sheavly/core/attachment/attachment.types';
import { dataUrl, splitNativeFiles, textWithLines } from '../http/native-parts.utils.js';
import { escapedLine } from '@sheavly/core/text/text.utils';
import { CHAT_FILE_RULE, TOOL_LABEL_MAX } from './chat-completions.constants.js';
import type { ToolFiles } from './chat-completions.types.js';
import { renderFilesFollow, renderToolFilesLabel } from './tool-files.prompt.js';

type NonAssistant = Exclude<ProviderMessage, { role: 'assistant' }>;

function textPart(text: string) {
  return { type: 'text', text };
}

function imagePart(file: ResolvedAttachment) {
  return { type: 'image_url', image_url: { url: dataUrl(file) } };
}

/**
 * A user message in Chat Completions form: a plain string when it holds no image (so a text
 * message always serialises the same), otherwise its text and then its images as parts.
 */
export function chatUserMessage(message: Extract<NonAssistant, { role: 'user' }>) {
  const { send, lines } = splitNativeFiles({ message, rule: CHAT_FILE_RULE });
  const text = textWithLines({ text: message.content, lines });

  if (send.length === 0) return { role: 'user', content: text };

  return {
    role: 'user',
    content: [...(text ? [textPart(text)] : []), ...send.map(imagePart)],
  };
}

/**
 * A tool message, which holds text only: the result's text, a line naming any file left out, and
 * when files are sent, a line saying they follow. Those files come back for the caller to put in
 * the message after the turn's tool messages.
 */
export function chatToolMessage(params: {
  message: Extract<NonAssistant, { role: 'tool' }>;
  toolName: string | undefined;
}): { message: Record<string, unknown>; files: ToolFiles | undefined } {
  const { message, toolName } = params;
  const { send, lines } = splitNativeFiles({ message, rule: CHAT_FILE_RULE });
  const follow = send.length > 0 ? [renderFilesFollow(send)] : [];
  const content = textWithLines({ text: message.content, lines: [...lines, ...follow] });

  return {
    message: { role: 'tool', tool_call_id: message.toolCallId, content },
    files: send.length > 0 ? { toolName, callId: message.toolCallId, files: send } : undefined,
  };
}

/**
 * The one user message that carries the files of every tool result of a turn, in call order: each
 * tool's files follow a text part that names the tool and the call, so the model reads them as the
 * tool's output and not as the user speaking.
 */
export function toolFilesMessage(turn: readonly ToolFiles[]) {
  return {
    role: 'user',
    content: turn.flatMap(({ toolName, callId, files }) => [
      textPart(
        renderToolFilesLabel({
          toolName:
            toolName === undefined
              ? undefined
              : quotedLabelText({ text: toolName, max: TOOL_LABEL_MAX.name }),
          callId: quotedLabelText({ text: callId, max: TOOL_LABEL_MAX.callId }),
        }),
      ),
      ...files.map(imagePart),
    ]),
  };
}

/**
 * A wire-supplied name or id as a JSON-quoted string of one bounded line: no control, separator
 * or format character (bidi marks and zero-width included), no `<`, at most `max` characters.
 */
function quotedLabelText(params: { text: string; max: number }): string {
  const { text, max } = params;
  const visible = text.replaceAll(/\p{Cf}/gu, '');
  const capped = Array.from(escapedLine(visible)).slice(0, max).join('').trim();

  return JSON.stringify(capped);
}
