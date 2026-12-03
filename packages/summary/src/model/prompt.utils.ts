import type { SummaryBody } from '@sheavly/core/summary/summary.types';
import { neutralize, oneLine } from '@sheavly/core/text/text.utils';
import type { Message } from '@sheavly/protocol/message/message.types';
import { summarySectionIdSchema } from '@sheavly/protocol/message/message.validator';
import {
  MAX_TOOL_INPUT_CHARS,
  MAX_TOOL_NAME_CHARS,
  MAX_TOOL_RESULT_CHARS,
} from './model.constants.js';
import { attachmentLine } from '../sections/attachment-line.utils.js';
import type { ModelSection } from '../sections/sections.types.js';
import {
  DEFAULT_SECTION_TEXTS,
  summaryInstructions as buildSummaryInstructions,
  summaryRequest as buildSummaryRequest,
} from './summary.prompt.js';

/** Default sections for a model-written checkpoint; callers may supply their own guidance. */
export function defaultModelSections(): readonly ModelSection[] {
  return DEFAULT_SECTION_TEXTS.map((section) => ({
    ...section,
    id: summarySectionIdSchema.parse(section.id),
  }));
}

/** Cuts `text` at `max` characters and marks the cut. */
function cut(params: { text: string; max: number }): string {
  const { text, max } = params;

  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/**
 * The attachments of a user or tool message as placeholder lines that hold their references, each
 * after a line break, or nothing. A summarizer only ever reads these lines, never a file's bytes or
 * text, so it can say in its sections which references exist.
 */
function attachmentLines(params: {
  message: Exclude<Message, { role: 'assistant' }>;
  redact: (text: string) => string;
}): string {
  const { message, redact } = params;

  return (message.attachments ?? [])
    .map((file) => `\n${attachmentLine({ file, redact })}`)
    .join('');
}

/**
 * One message of the span as a labelled block of text, long tool inputs and results cut. Text is
 * redacted before it is cut, so a credential is not left half-visible past a pattern.
 */
function renderMessage(params: { message: Message; redact: (text: string) => string }): string {
  const { message, redact } = params;

  if (message.role === 'user') {
    return `[user]\n${neutralize(redact(message.content))}${attachmentLines({ message, redact })}`;
  }

  if (message.role === 'tool') {
    const label = message.isError ? 'tool error' : 'tool result';
    const text = cut({ text: redact(message.content), max: MAX_TOOL_RESULT_CHARS });

    return `[${label}]\n${neutralize(text)}${attachmentLines({ message, redact })}`;
  }

  const calls = message.toolCalls.map((call) => {
    const input = cut({ text: redact(JSON.stringify(call.input)), max: MAX_TOOL_INPUT_CHARS });

    const name = cut({ text: redact(call.name), max: MAX_TOOL_NAME_CHARS });

    return `[assistant called ${neutralize(name)}] ${neutralize(input)}`;
  });

  return [message.content ? `[assistant]\n${neutralize(redact(message.content))}` : '', ...calls]
    .filter(Boolean)
    .join('\n');
}

/**
 * The span to summarize as plain text, one block per message, in order. `redact` hides credential
 * forms in what is sent to the summary model; the app knows its own forms, so it supplies it.
 */
export function renderSpan(params: {
  messages: readonly Message[];
  redact: (text: string) => string;
}): string {
  const { messages, redact } = params;

  return messages.map((message) => renderMessage({ message, redact })).join('\n\n');
}

/** Previous section bodies are redacted and tag-neutralized before the prompt frames them. */
export function renderPreviousSummary(params: {
  previous: SummaryBody | undefined;
  redact: (text: string) => string;
}): string | undefined {
  const { previous, redact } = params;

  return previous?.sections.length
    ? previous.sections
        .map(
          ({ title, body }) =>
            `## ${oneLine(neutralize(redact(title)))}\n${neutralize(redact(body))}`,
        )
        .join('\n\n')
    : undefined;
}

/** Public compatibility entry point; authored instructions live in the prompt module. */
export function summaryInstructions(sections: readonly ModelSection[]): string {
  return buildSummaryInstructions(sections);
}

/** Redacts and renders history data before passing it to the internal request template. */
export function summaryRequest(params: {
  previous: SummaryBody | undefined;
  messages: readonly Message[];
  redact: (text: string) => string;
}): string {
  const { previous, messages, redact } = params;

  return buildSummaryRequest({
    previous: renderPreviousSummary({ previous, redact }),
    history: renderSpan({ messages, redact }),
  });
}
