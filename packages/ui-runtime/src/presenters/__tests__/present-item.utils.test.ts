import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import {
  storedCommandCall,
  storedMessage,
  storedReasoning,
} from '../../testing/presenter-items.fake.js';
import { presentItem } from '../present-item.utils.js';
import { presentMessage } from '../present-message.utils.js';
import { presentToolCall } from '../present-tool-call.utils.js';

describe('presentItem', () => {
  it('presents a reply as presentMessage does', () => {
    expect(presentItem({ item: storedMessage() })).toEqual(presentMessage(storedMessage()));
  });

  it('presents a tool call as presentToolCall does, with the context it is given', () => {
    const item = storedCommandCall();
    const context = { node: nodeIdSchema.parse('cmd-1') };

    expect(presentItem({ item })).toEqual(presentToolCall({ item }));
    expect(presentItem({ item, context })).toEqual(presentToolCall({ item, context }));
  });

  it('has no view for reasoning, which is state the model needs and not something to draw', () => {
    expect(presentItem({ item: storedReasoning() })).toBeUndefined();
  });
});
