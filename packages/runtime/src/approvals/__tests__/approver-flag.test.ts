import { describe, expect, it } from 'vitest';
import { ApprovalListenerError } from '../../errors/approvals.errors.js';
import { numberedApprovals } from '../../testing/approvals.fake.js';
import type { ApprovalRegistry } from '../approvals.service.js';
import type { ApprovalUpdate } from '@sheavly/protocol/approval/approval.types';
import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';

// A conversation that has had an approver keeps a request waiting while none is attached; one that
// never had one refuses at once.

const a1 = approvalIdSchema.parse('a1');
const a2 = approvalIdSchema.parse('a2');
const s1 = sessionIdSchema.parse('s1');

const ask = (approvals: ApprovalRegistry, signal = new AbortController().signal) =>
  approvals.request({
    callId: callIdSchema.parse('c1'),
    sessionId: s1,
    tool: 'run_command',
    command: 'ls ..',
    concerns: [],
    signal,
  });

/** An approver that was accepted: attached, then confirmed, as an open subscription is. */
function listen(approvals: ApprovalRegistry): { updates: ApprovalUpdate[]; stop: () => void } {
  const updates: ApprovalUpdate[] = [];
  const listener = (update: ApprovalUpdate) => updates.push(update);
  const stop = approvals.subscribe(listener);

  approvals.confirmApprover(listener);

  return { updates, stop };
}

describe('a claim that is not confirmed', () => {
  it('leaves the flag as it was when it leaves: a later request is refused as before', async () => {
    const approvals = numberedApprovals();

    approvals.subscribe(() => undefined)();

    expect(approvals.listening).toBe(false);
    expect(approvals.askable).toBe(false);
    await expect(ask(approvals)).rejects.toMatchObject({ reason: 'no_listener' });
    expect(approvals.state(a1)).toBe('expired');
  });

  it('still makes a request wait while it is attached', async () => {
    const approvals = numberedApprovals();
    const stop = approvals.subscribe(() => undefined);
    const answer = ask(approvals);

    expect(approvals.state(a1)).toBe('requested');

    stop();
    approvals.cancelSession(s1);
    await expect(answer).rejects.toMatchObject({ reason: 'session_ended' });
  });

  it('leaves a request made while it was attached pending when it leaves, never resolved', async () => {
    const approvals = numberedApprovals();
    const stop = approvals.subscribe(() => undefined);
    const answer = ask(approvals);

    stop();

    expect(approvals.state(a1)).toBe('requested');
    expect(approvals.pending().map((request) => request.id)).toEqual(['a1']);
    // The window's request does not make the registry askable: only an accepted claim does.
    expect(approvals.askable).toBe(false);

    listen(approvals);
    approvals.respond({ id: a1, response: { decision: 'skip' } });

    await expect(answer).resolves.toEqual({ decision: 'skip' });
  });

  it('does not confirm after it left: a late confirmation changes nothing', async () => {
    const approvals = numberedApprovals();
    const listener = () => undefined;

    approvals.subscribe(listener)();
    approvals.confirmApprover(listener);

    expect(approvals.askable).toBe(false);
    await expect(ask(approvals)).rejects.toMatchObject({ reason: 'no_listener' });
  });

  it('sets the flag for good once confirmed while attached', () => {
    const approvals = numberedApprovals();
    const listener = () => undefined;
    const stop = approvals.subscribe(listener);

    expect(approvals.askable).toBe(true);

    approvals.confirmApprover(listener);
    stop();

    expect(approvals.listening).toBe(false);
    expect(approvals.askable).toBe(true);
  });
});

describe('a registry that has had an approver', () => {
  it('refuses a request when no one ever subscribed, as `no_listener`', async () => {
    const approvals = numberedApprovals();

    expect(approvals.askable).toBe(false);
    await expect(ask(approvals)).rejects.toMatchObject({
      reason: 'no_listener',
      message: 'No one is listening for approvals',
    });
    expect(approvals.state(a1)).toBe('expired');
  });

  it('does not count an observer as an approver', async () => {
    const approvals = numberedApprovals();

    approvals.observe(() => undefined);

    expect(approvals.askable).toBe(false);
    await expect(ask(approvals)).rejects.toMatchObject({ reason: 'no_listener' });
  });

  it('keeps a request made after the last listener left waiting, and answerable by a later one', async () => {
    const approvals = numberedApprovals();

    listen(approvals).stop();

    expect(approvals.listening).toBe(false);
    expect(approvals.askable).toBe(true);

    const answer = ask(approvals);

    expect(approvals.state(a1)).toBe('requested');
    expect(approvals.pending().map((request) => request.id)).toEqual(['a1']);

    const { updates } = listen(approvals);

    approvals.respond({ id: a1, response: { decision: 'approve' } });

    await expect(answer).resolves.toEqual({ decision: 'approve' });
    expect(approvals.state(a1)).toBe('answered');
    expect(updates.map((update) => update.type)).toEqual(['approval_resolved']);
  });

  it('keeps a request that was waiting when its listener left, and a late listener can answer it', async () => {
    const approvals = numberedApprovals();
    const first = listen(approvals);
    const answer = ask(approvals);

    first.stop();

    expect(approvals.state(a1)).toBe('requested');
    expect(approvals.pending().map((request) => request.id)).toEqual(['a1']);

    listen(approvals);
    approvals.respond({ id: a1, response: { decision: 'skip' } });

    await expect(answer).resolves.toEqual({ decision: 'skip' });
  });

  it('settles on its first answer and refuses a second, whoever sends it', async () => {
    const approvals = numberedApprovals();
    const first = listen(approvals);
    const answer = ask(approvals);

    first.stop();
    approvals.respond({ id: a1, response: { decision: 'approve' } });

    expect(() => approvals.respond({ id: a1, response: { decision: 'skip' } })).toThrow(
      /\(it is answered\)/,
    );
    await expect(answer).resolves.toEqual({ decision: 'approve' });
  });

  it('is cancelled by the end of its session while no one is attached', async () => {
    const approvals = numberedApprovals();

    listen(approvals).stop();

    const answer = ask(approvals);

    approvals.cancelSession(s1);

    await expect(answer).rejects.toMatchObject({ reason: 'session_ended' });
    expect(approvals.state(a1)).toBe('cancelled');
    expect(approvals.pending()).toEqual([]);
  });

  it('is cancelled by an abort while no one is attached', async () => {
    const approvals = numberedApprovals();
    const controller = new AbortController();

    listen(approvals).stop();

    const answer = ask(approvals, controller.signal);

    controller.abort();

    await expect(answer).rejects.toThrow();
    expect(approvals.state(a1)).toBe('cancelled');
  });

  it('never clears the flag: every listener leaving and returning leaves requests waiting', async () => {
    const approvals = numberedApprovals();

    listen(approvals).stop();
    listen(approvals).stop();
    listen(approvals).stop();

    expect(approvals.askable).toBe(true);

    const waiting = ask(approvals);
    const another = ask(approvals);

    expect(approvals.pending().map((request) => request.id)).toEqual(['a1', 'a2']);

    approvals.cancelSession(s1);
    await expect(waiting).rejects.toMatchObject({ reason: 'session_ended' });
    await expect(another).rejects.toMatchObject({ reason: 'session_ended' });
  });

  it('has no timeout: it still waits when its listener left long ago', async () => {
    const approvals = numberedApprovals();

    listen(approvals).stop();

    const answer = ask(approvals);
    const settled = await Promise.race([
      answer.then(() => 'settled'),
      new Promise<string>((resolve) => {
        setTimeout(() => resolve('waiting'), 50);
      }),
    ]);

    expect(settled).toBe('waiting');
    approvals.respond({ id: a1, response: { decision: 'approve' } });
    await expect(answer).resolves.toEqual({ decision: 'approve' });
  });

  it('tells two listeners the same, and the second answer finds it answered', async () => {
    const approvals = numberedApprovals();
    const one = listen(approvals);
    const two = listen(approvals);
    const answer = ask(approvals);

    approvals.respond({ id: a1, response: { decision: 'approve' } });

    expect(() => approvals.respond({ id: a1, response: { decision: 'approve' } })).toThrow(
      /\(it is answered\)/,
    );
    await answer;
    expect(one.updates).toEqual(two.updates);
  });

  it('still expires a request a listener throws on', async () => {
    const approvals = numberedApprovals();

    approvals.subscribe(() => {
      throw new Error('UI bug');
    });

    await expect(ask(approvals)).rejects.toBeInstanceOf(ApprovalListenerError);
    expect(approvals.state(a1)).toBe('expired');
    expect(approvals.pending()).toEqual([]);

    const waiting = ask(approvals);

    await expect(waiting).rejects.toBeInstanceOf(ApprovalListenerError);
    expect(approvals.state(a2)).toBe('expired');
  });
});
