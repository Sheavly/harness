import type { NodeId } from '@sheavly/protocol/node/node.types';
import type { RemoteConversation } from '../client/conversation.service.js';
import type { ViewsHost } from '../react-screen/react-screen.types.js';
import type { ViewsFooter } from '../react-screen/views-footer.service.js';
import { followViews } from '../tui/follow-views.helper.js';

/**
 * Shows the views anchored to `node`, the agent a follower follows, in `view`'s footer, and
 * writes each to the scrollback through `write` when it is done (`followViews`). A view anchored
 * to any other node, and a view with no anchor, is not the followed agent's: it is ignored, not
 * shown and not written; one whose anchor moves off `node` reads as removed, so its last state is
 * written. No optional surface is announced, as a follower has no status line to
 * spare for a status view, so a status or a panel view anchored to `node` is a transcript view
 * here and is not lost. A log such a view binds to a node shows the lines of that node, which is
 * one more read of the conversation, made only while the view is live. One `notice` says that the feed was lost; a backend with no views channel
 * says nothing. Follows at once; call `close()` of the result to write what is live and stop.
 */
export function followNodeViews(params: {
  conversation: RemoteConversation;
  view: ViewsHost;
  node: NodeId;
  write: (text: string) => void;
  notice: (text: string) => void;
}): ViewsFooter {
  const { conversation, view, node, write, notice } = params;

  return followViews({
    watch: (watching) => conversation.watchViews(watching),
    view,
    write,
    notice,
    surfaces: [],
    sources: conversation.sourcePort(),
    accept: (views) => views.filter((candidate) => candidate.anchor?.node === node),
  });
}
