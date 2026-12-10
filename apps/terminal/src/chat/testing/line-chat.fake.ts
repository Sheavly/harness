import { conversationDetailsSchema } from '@sheavly/protocol/server/server.validator';
import { NO_PANELS_SAID } from '../../views/panel-list.constants.js';
import type { PlainViews } from '../chat.types.js';

/** Test-only: the plain views of a conversation that has none: no panels, nothing to print. */
export const idleViews: PlainViews = {
  panels: { list: () => NO_PANELS_SAID, show: () => NO_PANELS_SAID },
  commitLive: () => undefined,
  close: () => undefined,
  showPromptOf: () => undefined,
  abandon: () => undefined,
};

export const lineChatDetails = conversationDetailsSchema.parse({
  id: '11111111-1111-4111-8111-111111111111',
  title: 'Test',
  session: 'main',
  running: false,
  startedAt: 0,
  workspace: '/workspace',
  profile: '22222222-2222-4222-8222-222222222222',
  model: {
    id: '33333333-3333-4333-8333-333333333333',
    name: 'Test',
    adapter: 'openai',
    model: 'test',
  },
  models: [],
  projectTrust: 'no_hooks',
  permissionMode: 'ask',
});
