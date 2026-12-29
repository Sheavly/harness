import type { ApprovalRequest } from '@sheavly/protocol/approval/approval.types';
import { approvalRequestSchema } from '@sheavly/protocol/approval/approval.validator';

/**
 * Approval requests as the registry holds them and the tree channel stores them, parsed with the
 * wire schema. `run_command` asks for a command no grant covers: it offers to run it, to grant it
 * for the session or for good, and to skip it.
 */
export const storedApproval = (): ApprovalRequest =>
  approvalRequestSchema.parse({
    id: 'a3c1e7d2-6f1b-4a43-9a52-0f6a0c1d2e3f',
    callId: 'call_07',
    tool: 'run_command',
    command: 'git push origin main',
    concerns: [{ argument: 'git push origin main', reason: 'is not in your allowed commands' }],
    options: ['approve', 'allow_session', 'always_allow', 'skip', 'skip_with_message'],
    keeps: ['git push *'],
  });

/** A request that offers only what has no grant to keep: run once, or skip. */
export const storedOnceApproval = (): ApprovalRequest =>
  approvalRequestSchema.parse({
    id: 'b4d2f8e3-7a2c-4b54-8b63-1a7b1d2e3f40',
    callId: 'call_08',
    tool: 'run_command',
    command: 'rm -rf build && npm run build',
    concerns: [{ argument: 'rm -rf build', reason: 'is not in your allowed commands' }],
    options: ['approve', 'skip', 'skip_with_message'],
  });

/**
 * A cut approval as the tree channel stores it: the command is a prefix of the real one, the first
 * concern says so, and only skips are offered (no run, no grant, no `keeps`).
 */
export const storedCutApproval = (): ApprovalRequest =>
  approvalRequestSchema.parse({
    id: 'c5e3a9f4-8b3d-4c65-9c74-2b8c2e3f4051',
    callId: 'call_09',
    tool: 'run_command',
    command: `echo ${'a'.repeat(120)}`,
    concerns: [
      {
        argument: 'command',
        reason:
          "Only the first 125 of 200125 characters of the command are in this entry: do not approve it from this text, read the whole request on the conversation's stream",
      },
      { argument: 'echo', reason: 'is not in your allowed commands' },
    ],
    options: ['skip', 'skip_with_message'],
  });

/** The same request with `command` and `concerns` of the test's choosing, for a hostile one. */
export function approvalWith(
  more: Partial<Pick<ApprovalRequest, 'command' | 'concerns' | 'options' | 'tool'>>,
): ApprovalRequest {
  return approvalRequestSchema.parse({ ...storedApproval(), ...more });
}
