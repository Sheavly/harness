import type { ConversationId } from '@sheavly/protocol/server/server.types';
import { useConversationSession } from '../conversation/use-conversation-session.helper.js';
import { ConversationViews } from '../views/conversation-views.component.js';
import { CHAT_TEXT } from './chat.constants.js';
import type { SessionStatus } from '../conversation/conversation.types.js';
import type { ScreenProps } from './chat.types.js';
import { ConversationHeader } from './conversation-header.component.js';
import { PromptBox } from './prompt-box.component.js';
import { useConversationTitle } from './use-conversation-title.helper.js';

/** Why the approvals cannot be answered now, in the page's words: the conversation ended, or the stream is lost. */
function approvalsLockedReason(status: SessionStatus): string | undefined {
  if (status.phase === 'ended') return CHAT_TEXT.approvalsEnded;

  return status.phase === 'failed' || status.viewsLost ? CHAT_TEXT.approvalsLost : undefined;
}

/**
 * One running conversation: its header, the views the runtime draws for it (the transcript, the
 * status bar, the panels, the approvals and the notices) and the prompt box. It is the same
 * conversation from every tab and from the terminal: all of them read its channels from the start.
 */
export function ConversationScreen(props: ScreenProps & { id: ConversationId }) {
  const { client, go, id } = props;
  const { session, status, reconnect } = useConversationSession({ client, id });
  const title = useConversationTitle({ client, id });

  if (session === undefined) return <p role="status">{CHAT_TEXT.connecting}</p>;

  return (
    <ConversationViews
      client={client}
      id={id}
      feed={session.feed}
      leftOut={status.leftOut}
      approvals={{
        waiting: status.approvals,
        lockedReason: approvalsLockedReason(status),
        onSkip: (ids) => {
          void session.skipApprovals(ids);
        },
      }}
      onDismiss={(key) => {
        session.dismiss(key);
      }}
      header={
        <ConversationHeader
          title={title}
          status={status}
          onBack={() => {
            go({ kind: 'list' });
          }}
          onReconnect={reconnect}
          onClose={() => {
            void session.close();
          }}
        />
      }
      composer={
        <PromptBox
          status={status}
          onSend={(text) => session.send(text)}
          onStop={() => {
            void session.stop();
          }}
        />
      }
    />
  );
}
