import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { MAX_SHOWN_TEXT_CHARS, PLAIN_TEXT_NOTE, VIEW_KEYS } from './presenters.constants.js';
import type { MessageItem, PresentedView } from './presenters.types.js';
import { presentedView, presentSafely, viewKeyOf } from './presented-view.utils.js';
import { shownNotes, shownText } from './shown-text.utils.js';

/** What a message that did not end well says under its text. */
function endingNote(reason: MessageItem['reason']): AuthoredComponent | undefined {
  if (reason === 'completed') return undefined;

  return ui.text({
    content: reason === 'interrupted' ? 'This reply was interrupted.' : 'This reply failed.',
    tone: reason === 'interrupted' ? 'muted' : 'danger',
  });
}

/**
 * The reply as it is drawn: its markdown, which the host's rule makes core components, or when
 * that is refused (`plain`) its text as plain code. Either way what a model wrote is data: the
 * markdown rule removes what could hide, and the plain form shows it escaped and says so.
 */
function messageBody(params: { item: MessageItem; plain: boolean }): AuthoredComponent[] {
  const { item, plain } = params;

  if (!plain) return [ui.markdown({ id: 'text', source: item.text })];

  const shown = shownText({ text: item.text, maxChars: MAX_SHOWN_TEXT_CHARS, multiline: true });
  const notes = [PLAIN_TEXT_NOTE, ...shownNotes({ shown, what: 'reply' })];

  return [
    ui.code({ id: 'text', text: shown.text, wrap: true }),
    ...notes.map((content) => ui.text({ content, tone: 'muted', size: 'small' })),
  ];
}

/**
 * A reply item as a transcript view: markdown through the host's normalisation, so the UI draws
 * core components and never parses it. A reply the rule refuses (over a cap) is shown as plain
 * text with a note, not failed. Pure; never throws: an item that is not what it claims to be
 * (a missing text, a throwing getter) is a view that says it could not be shown.
 */
export function presentMessage(item: MessageItem): PresentedView {
  return presentSafely({
    kind: VIEW_KEYS.message,
    surface: 'transcript',
    idOf: () => item.id,
    present: () =>
      presentedView({
        key: viewKeyOf({ kind: VIEW_KEYS.message, name: item.id }),
        surface: 'transcript',
        build: (plain) => ui.stack(...messageBody({ item, plain }), endingNote(item.reason)),
      }),
  });
}
