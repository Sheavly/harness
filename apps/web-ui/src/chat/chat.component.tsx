import type { WebClient } from '../ports/ports.types.js';
import { ConversationList } from './conversation-list.component.js';
import { ConversationScreen } from './conversation-screen.component.js';
import { StoredConversation } from './stored-conversation.component.js';
import { useRoute } from './use-route.helper.js';

/**
 * The page's one screen at a time, chosen by the address: the list of conversations, a running
 * conversation, or a stored one read-only. A screen is made again for another conversation (its
 * `key` is the id), so nothing of the last one stays in the next.
 */
export function Chat(props: { client: WebClient }) {
  const { client } = props;
  const { route, go } = useRoute();

  switch (route.kind) {
    case 'conversation':
      return <ConversationScreen key={route.id} client={client} go={go} id={route.id} />;
    case 'stored':
      return <StoredConversation key={route.id} client={client} go={go} id={route.id} />;
    case 'list':
      return <ConversationList client={client} go={go} />;
  }
}
