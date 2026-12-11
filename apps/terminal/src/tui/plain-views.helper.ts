import { stripVTControlCharacters } from 'node:util';
import type { SourcePort } from '@sheavly/ui-runtime/live/live.types';
import { LINE_COLUMNS } from '../chat/chat.constants.js';
import type { PlainViews, PromptLine } from '../chat/chat.types.js';
import type { ViewsWatcher } from '../client/client.types.js';
import { defaultPalette } from '../theme/palette.utils.js';
import { drawViewsAsText } from '../views/text-draw-views.helper.js';
import { followedFooter } from './follow-views.helper.js';

/**
 * Follows the conversation's views for the plain line chat and prints each one once, when it is
 * final (removed, idle, or live when a run ends or the chat is left), with how often it changed;
 * never an intermediate state. The footer's own placer decides when a view is final. Only the
 * panels are announced, so a status or a notification view is a transcript view here and prints as
 * a block: a line chat has no status line to show it in. A backend with no views channel is quiet.
 * A views feed that is lost is said in one `✗ lost the views` line. A log bound to a node is read
 * for as long as its view is live, so the block printed holds the newest lines it had then (a view
 * whose source is being read is not idle, and nothing is printed of it before it is final).
 *
 * `write` is the chat's output and `lineOpen` says whether what it wrote last left a line open (a
 * reply that is streaming): a block never lands inside it, nor after the prompt when the chat has
 * said where it is (`showPromptOf`): the prompt is cleared for it and drawn again after it. What
 * is printed has no escape in it. `abandon` stops all printing, what the views owe included.
 */
export function startPlainViews(params: {
  watch: ViewsWatcher;
  write: (text: string) => void;
  lineOpen: () => boolean;
  /** Where the output of the nodes the views' logs bind comes from; without it a log prints the name of its node. */
  sources?: SourcePort;
}): PlainViews {
  const { watch, write, lineOpen, sources } = params;
  let prompt: PromptLine | undefined;
  let abandoned = false;
  const print = (text: string) => {
    if (abandoned) return;

    // A reply's line is ended before the block, and the reply goes on below it: no prompt is drawn
    // there for it to land after. A prompt's line is cleared and drawn again after the block.
    const streaming = lineOpen();

    if (streaming) write('\n');
    else if (prompt?.showing()) prompt.clear();

    write(stripVTControlCharacters(text));

    if (!streaming && prompt?.showing()) prompt.restore();
  };
  // What `/views` says is written by the chat: it starts on a line of its own, as a block does.
  const onOwnLine = (text: string) => stripVTControlCharacters(lineOpen() ? `\n${text}` : text);
  const notice = (text: string) => print(`${text}\n`);
  const footer = followedFooter({
    watch,
    notice,
    footer: {
      columns: () => LINE_COLUMNS,
      palette: defaultPalette,
      noColor: () => true,
      write: print,
      redraw: () => undefined,
      surfaces: ['panel'],
      draw: drawViewsAsText,
      ...(sources && { sources }),
    },
  });

  return {
    panels: {
      list: () => onOwnLine(footer.listPanels()),
      show: (target) => onOwnLine(footer.showPanel(target)),
    },
    commitLive: () => footer.commitLive(),
    close: () => footer.close(),
    showPromptOf: (shown) => void (prompt = shown),
    abandon: () => void (abandoned = true),
  };
}
