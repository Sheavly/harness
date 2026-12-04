import { answerWhileWaiting } from '@sheavly/client/approvals/approvals.helper';
import type { TreeApproval } from '@sheavly/client/approvals/approvals.types';
import { watchTreeApprovals } from '@sheavly/client/approvals/watch-tree-approvals.helper';
import type { createClient } from '@sheavly/client/client/client.helper';
import type { ApprovalResponse } from '@sheavly/protocol/approval/approval.types';
import type { ConversationId } from '@sheavly/protocol/server/server.types';

/**
 * Test-only: a UI that answers a conversation's approvals through its tree channel
 * (`watchTreeApprovals`), as a front end does, with `response` (approve by default). Resolves once
 * the backend has accepted the claim, so a prompt sent after it waits for an answer instead of
 * being refused. `heard` holds each approval, once, as the tree showed it, with the node that
 * asked. `stop` leaves the tree and waits for the answers sent; it rejects with what an answer or
 * the watch failed with.
 */
export async function answerApprovals(params: {
  client: ReturnType<typeof createClient>;
  id: ConversationId;
  response?: ApprovalResponse;
}) {
  const { client, id, response = { decision: 'approve' } } = params;
  const leave = new AbortController();
  const heard: TreeApproval[] = [];
  const answers: Promise<void>[] = [];
  const failures: unknown[] = [];
  const watch = await watchTreeApprovals({
    client,
    id,
    signal: leave.signal,
    onApproval: (approval) => {
      heard.push(approval);
      answers.push(
        answerWhileWaiting(() =>
          client.send('answerApproval', {
            id,
            approval: approval.request.id,
            body: { response },
          }),
        ).catch((caughtError: unknown) => void failures.push(caughtError)),
      );
    },
  });

  return {
    heard,
    stop: async (): Promise<void> => {
      leave.abort();
      await watch.ended;
      await Promise.all(answers);

      if (failures.length > 0) throw failures[0];
    },
  };
}
