import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { presentApproval } from '../presenters/present-approval.utils.js';
import { presentNodeTree } from '../presenters/present-node-tree.utils.js';
import { presentToolCall } from '../presenters/present-tool-call.utils.js';
import { presentUsage } from '../presenters/present-usage.utils.js';
import { presentMessage } from '../presenters/present-message.utils.js';
import type { PresentedView } from '../presenters/presenters.types.js';
import {
  storedApproval,
  storedCutApproval,
  storedOnceApproval,
} from './presenter-approvals.fake.js';
import {
  storedCommandCall,
  storedEditCall,
  storedInterruptedCall,
  storedLaunchedTaskCall,
  storedMessage,
  storedOmittedResultCall,
} from './presenter-items.fake.js';
import { storedTree } from './presenter-tree.fake.js';
import { gappedUsage, storedUsage } from './presenter-usage.fake.js';

/**
 * Every presenter on every stored fixture: one for each item kind that has a view, a cut approval,
 * a result left out and a launched task. What the guards of the presenters run over, so a case
 * added here is checked by all of them.
 */
export function presentedFixtures(): { name: string; view: PresentedView }[] {
  const node = nodeIdSchema.parse('cmd-1');

  return [
    { name: 'message', view: presentMessage(storedMessage()) },
    {
      name: 'command call',
      view: presentToolCall({ item: storedCommandCall(), context: { node } }),
    },
    { name: 'result left out', view: presentToolCall({ item: storedOmittedResultCall() }) },
    { name: 'launched task', view: presentToolCall({ item: storedLaunchedTaskCall() }) },
    { name: 'edit call', view: presentToolCall({ item: storedEditCall() }) },
    { name: 'interrupted call', view: presentToolCall({ item: storedInterruptedCall() }) },
    { name: 'approval', view: presentApproval(storedApproval()) },
    { name: 'approval offering once', view: presentApproval(storedOnceApproval()) },
    { name: 'cut approval', view: presentApproval(storedCutApproval()) },
    { name: 'node tree', view: presentNodeTree(storedTree()) },
    { name: 'usage', view: presentUsage(storedUsage()) },
    { name: 'usage with gaps', view: presentUsage(gappedUsage()) },
  ];
}
