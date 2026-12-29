import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { MAX_SHOWN_TEXT_CHARS, PLAIN_TEXT_NOTE } from './presenters.constants.js';
import { headOf, shownNotes, shownText } from './shown-text.utils.js';

/** Small muted lines under a block: what was cut or escaped, said and never silent. */
function noteLines(notes: readonly string[]): AuthoredComponent[] {
  return notes.map((content) => ui.text({ content, tone: 'muted', size: 'small' }));
}

/**
 * Untrusted prose (a reply, a tool's result) as components: markdown, which the host's rule makes
 * core components, or when that was refused (`plain`) the text as plain code with a note. What a
 * model or a tool wrote is data in both forms: the rule removes what could hide, and the plain form
 * shows it escaped. A text over the bound is cut and says so.
 */
export function textBlock(params: {
  part: string;
  text: string;
  what: string;
  plain: boolean;
}): AuthoredComponent[] {
  const { part, text, what, plain } = params;

  if (!plain) {
    const head = headOf({ text, maxChars: MAX_SHOWN_TEXT_CHARS });

    return [
      ui.markdown({ id: part, source: head.text }),
      ...noteLines(shownNotes({ shown: head, what })),
    ];
  }

  const shown = shownText({ text, maxChars: MAX_SHOWN_TEXT_CHARS, multiline: true });

  return [
    ui.code({ id: part, text: shown.text, wrap: true }),
    ...noteLines([PLAIN_TEXT_NOTE, ...shownNotes({ shown, what })]),
  ];
}
