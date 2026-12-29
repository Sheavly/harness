/**
 * What this enforces: an approval request that is not what it claims to be is a view that offers
 * to skip it when it can be skipped and nothing else, never to run or grant it, and never an
 * exception. What it does NOT enforce: that the registry accepts the skip (the request's own
 * options do that).
 */
import { describe, expect, it } from 'vitest';
import { approvalResponseOfferedBy } from '@sheavly/protocol/approval/approval.validator';
import { parseHarnessCall } from '../../action/harness-actions.validator.js';
import { malformed } from '../../testing/malformed-values.fake.js';
import {
  componentsOf,
  presentedText,
  presentedViewProblems,
} from '../../testing/presented-view.fake.js';
import { storedApproval, storedCutApproval } from '../../testing/presenter-approvals.fake.js';
import { presentApproval } from '../present-approval.utils.js';
import type { PresentedView } from '../presenters.types.js';

/** The decisions a view sends, by the closed table's reading of each action. */
function decisionsOf(view: PresentedView): string[] {
  const buttons = componentsOf({ root: view.root, type: 'button' }).map(({ action }) => action);

  return buttons.map((action) => {
    const call = parseHarnessCall({
      name: action.name,
      payload: action.payload,
      values: undefined,
    });

    return call?.name === 'answer-approval' ? call.response.decision : 'unreadable';
  });
}

const BROKEN = [
  ['a command that is undefined', { command: undefined }],
  ['a command that is a number', { command: 42 }],
  ['concerns that are undefined', { concerns: undefined }],
  ['a concern with no reason', { concerns: [{ argument: 'x' }] }],
  ['a tool that is undefined', { tool: undefined }],
  ['keeps that are not a list', { keeps: 'git push *' }],
] as const;

describe('presentApproval never throws', () => {
  it.each(BROKEN)('offers to skip, and nothing else, for %s', (_name, fields) => {
    const request = malformed(storedApproval(), fields);
    const view = presentApproval(request);

    expect(decisionsOf(view)).toEqual(['skip']);
    expect(componentsOf({ root: view.root, type: 'form' })).toEqual([]);
    expect(JSON.stringify(view.root)).not.toMatch(
      /"decision":"(approve|allow_session|always_allow)"/,
    );
    expect(presentedText(view)).toContain('could not be shown');
    expect(presentedViewProblems(view)).toEqual([]);
  });

  it('keeps the approval’s key and sends an answer the request’s own options accept', () => {
    const request = malformed(storedApproval(), { command: undefined });
    const view = presentApproval(request);
    const [button] = componentsOf({ root: view.root, type: 'button' });
    const call = parseHarnessCall({
      name: button?.action.name ?? '',
      payload: button?.action.payload,
      values: undefined,
    });

    expect(view.key).toBe(`approval.${request.id}`);
    expect(call).toMatchObject({ name: 'answer-approval', approval: request.id });
    expect(
      approvalResponseOfferedBy(request.options).safeParse(
        call?.name === 'answer-approval' ? call.response : undefined,
      ).success,
    ).toBe(true);
  });

  it('offers nothing when the request does not offer skip, or has no id or options', () => {
    const noSkip = malformed(storedApproval(), { command: undefined, options: ['approve'] });
    const noId = malformed(storedApproval(), { command: undefined, id: undefined });
    const noOptions = malformed(storedApproval(), { command: undefined, options: undefined });

    for (const request of [noSkip, noId, noOptions]) {
      const view = presentApproval(request);

      expect(decisionsOf(view)).toEqual([]);
      expect(presentedText(view)).toContain('could not be shown');
      expect(presentedViewProblems(view)).toEqual([]);
    }
  });

  it('never offers more than a cut approval offers, malformed or not', () => {
    const request = malformed(storedCutApproval(), { concerns: undefined });

    expect(decisionsOf(presentApproval(request))).toEqual(['skip']);
  });

  it('answers for a request that is not an object, and for a getter that throws', () => {
    const throwing = Object.defineProperty({ ...storedApproval() }, 'command', {
      enumerable: true,
      get() {
        throw new TypeError('no command');
      },
    });

    for (const request of [undefined, null, 7, throwing]) {
      const view = presentApproval(request as never);

      expect(JSON.stringify(view.root)).not.toMatch(
        /"decision":"(approve|allow_session|always_allow)"/,
      );
      expect(presentedViewProblems(view)).toEqual([]);
    }

    expect(decisionsOf(presentApproval(throwing as never))).toEqual(['skip']);
  });
});
