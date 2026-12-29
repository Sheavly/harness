import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { VIEW_KEYS } from './presenters.constants.js';
import type { MessageItem, PresentedView } from './presenters.types.js';
import { presentedView, presentSafely, viewKeyOf } from './presented-view.utils.js';
import { textBlock } from './text-block.utils.js';

/** What a message that did not end well says under its text. */
function endingNote(reason: MessageItem['reason']): AuthoredComponent | undefined {
  if (reason === 'completed') return undefined;

  return ui.text({
    content: reason === 'interrupted' ? 'This reply was interrupted.' : 'This reply failed.',
    tone: reason === 'interrupted' ? 'muted' : 'danger',
  });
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
        build: (plain) =>
          ui.stack(
            ...textBlock({ part: 'text', text: item.text, what: 'reply', plain }),
            endingNote(item.reason),
          ),
      }),
  });
}
