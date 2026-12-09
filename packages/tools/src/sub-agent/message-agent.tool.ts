import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { attributeValue } from '@sheavly/core/text/text.utils';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import type { MessageAgentOptions } from './message-agent.types.js';
import {
  messageAgentPrompts,
  releasedAgentPrompt,
  sentToIdlePrompt,
  sentToRunningPrompt,
} from './message-agent.prompt.js';
import { continueIdleAgent } from './sub-agent-continue.helper.js';

/**
 * `message_agent`: steers a running sub-agent without stopping it. The message waits in the
 * sub-agent's inbox and is added to its conversation at its next model call. Only the session
 * that started a sub-agent (or one above it) may message it; the registry refuses others. A
 * sub-agent that is idle, its report delivered, is continued by its starter's message, which is
 * the prompt of its next run on the history it already has; a message from above the starter
 * waits in its inbox until then.
 */
export function createMessageAgentTool(options: MessageAgentOptions) {
  const { sessions, children } = options;

  return defineTool({
    name: 'message_agent',
    description: messageAgentPrompts.description,
    inputSchema: z.object({
      session: sessionIdSchema.min(1).describe(messageAgentPrompts.session),
      message: z.string().min(1).describe(messageAgentPrompts.message),
    }),
    execute: async ({ input: { session: id, message }, context }) => {
      if (!context.session) {
        throw new ToolCallError({
          reason: 'unavailable',
          message: 'message_agent only works inside an agent session',
        });
      }

      if (sessions.isReleased(id)) {
        throw new ToolCallError({ reason: 'not_found', message: releasedAgentPrompt(id) });
      }

      const sender = context.session.id;
      const target = sessions.get(id);
      // The title is written by whoever started the sub-agent (an extension names its own), and it
      // sits inside quotes: one line, no tag, and no quote that could end the quoted title early.
      const title = attributeValue(target?.title ?? id);

      if (target?.state === 'idle') {
        const continued = continueIdleAgent({
          options,
          id,
          title,
          message,
          sender,
          starter: target && 'parentId' in target ? target.parentId : undefined,
          call: { callId: context.callId, description: context.description },
        });

        if (continued !== undefined) return continued;
      }

      children.send({ id, content: message, from: sender });

      return target?.state === 'idle'
        ? sentToIdlePrompt({ title, sessionId: id })
        : sentToRunningPrompt({ title, sessionId: id });
    },
  });
}
