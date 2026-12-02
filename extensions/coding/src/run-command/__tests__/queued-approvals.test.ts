import { describe, expect, it, vi } from 'vitest';
import type { ApprovalRequest } from '@sheavly/protocol/approval/approval.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { ApprovalRegistry } from '@sheavly/runtime/approvals/approvals.service';
import { CommandRefusedError } from '../../errors/run-command.errors.js';
import { approvalRequesterOf } from '../../testing/approval-requester.fake.js';
import { testPermissions } from '../../testing/permissions.fake.js';
import { parseCommand } from '../allow-list.utils.js';
import { AskQueue } from '../ask-queue.service.js';
import { confirmCommand } from '../command-approval.helper.js';

/** Commands queued behind a question: the user's answer to it decides what the rest are asked. */
function setup(permissions = testPermissions({}, true)) {
  const registry = new ApprovalRegistry();
  const queue = new AskQueue();
  const requests: ApprovalRequest[] = [];

  registry.subscribe((update) => {
    if (update.type === 'approval_requested') requests.push(update.request);
  });

  const confirm = (
    command: string,
    extra: { signal?: AbortSignal; outsideCwd?: string } = {},
  ): Promise<void> => {
    const parsed = parseCommand(command);

    if (!parsed.ok) throw new Error(parsed.reason);

    return confirmCommand({
      tool: 'run_command',
      command,
      steps: parsed.steps,
      permissions,
      approvals: approvalRequesterOf(registry),
      call: { callId: callIdSchema.parse('queued') },
      signal: extra.signal ?? new AbortController().signal,
      askQueue: queue,
      outsideCwd: extra.outsideCwd,
    });
  };

  /** Answers the one request that is waiting, once it is. */
  const answerNext = async (decision: 'approve' | 'allow_session' | 'always_allow' | 'skip') => {
    await vi.waitFor(() => expect(registry.pending()).toHaveLength(1));

    const [waiting] = registry.pending();

    if (!waiting) throw new Error('no request is waiting');
    registry.respond({ id: waiting.id, response: { decision } });
  };

  /** Interrupts `call` once a question is open, and waits for it to be refused. */
  const interrupt = async (params: { abort: AbortController; call: Promise<void> }) => {
    const refused = expect(params.call).rejects.toThrow();

    await vi.waitFor(() => expect(registry.pending()).toHaveLength(1));
    params.abort.abort(new Error('interrupted'));
    await refused;
  };

  return {
    registry,
    permissions,
    confirm,
    answerNext,
    interrupt,
    requests,
    asked: () => requests.length,
  };
}

describe('commands queued behind one the user answers', () => {
  it('"always allow" on the first resolves the ones its entry covers, with no question', async () => {
    const { registry, permissions, confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const second = confirm('npx eslint lib');
    const third = confirm('npx eslint --fix .');

    await answerNext('always_allow');
    await Promise.all([first, second, third]);

    expect(asked()).toBe(1);
    expect(registry.pending()).toEqual([]);
    expect(permissions.kept).toEqual(['npx eslint *']);
  });

  it('"allow for this session" on the first resolves the ones its entry covers', async () => {
    const { permissions, confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const second = confirm('npx eslint lib');

    await answerNext('allow_session');
    await Promise.all([first, second]);

    expect(asked()).toBe(1);
    expect(permissions.sessionKept).toEqual(['npx eslint *']);
    expect(permissions.kept).toEqual([]);
  });

  it.each([
    [
      '"approve" on the first grants nothing, so the next is asked about too',
      () => testPermissions({}, true),
    ],
    [
      'every line is asked about in always_ask mode, whatever was answered before',
      () => testPermissions({ mode: 'always_ask' }, true),
    ],
  ])('%s', async (_name, permissions) => {
    const { confirm, answerNext, asked } = setup(permissions());
    const first = confirm('npx eslint src');
    const second = confirm('npx eslint lib');

    await answerNext('approve');
    await answerNext('approve');
    await Promise.all([first, second]);

    expect(asked()).toBe(2);
  });

  it('a command with another base is still asked about', async () => {
    const { confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const other = confirm('npx vitest run');

    await answerNext('always_allow');
    await answerNext('approve');
    await Promise.all([first, other]);

    expect(asked()).toBe(2);
  });

  it('a line run outside the workspace is asked about whatever was granted', async () => {
    const { confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const elsewhere = confirm('npx eslint lib', { outsideCwd: '/work/other' });

    await answerNext('always_allow');
    await answerNext('approve');
    await Promise.all([first, elsewhere]);

    expect(asked()).toBe(2);
  });

  it('a skipped first does not answer for the next', async () => {
    const { confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const second = confirm('npx eslint lib');
    const skipped = expect(first).rejects.toBeInstanceOf(CommandRefusedError);

    await answerNext('skip');
    await skipped;
    await answerNext('approve');
    await second;

    expect(asked()).toBe(2);
  });

  it('a call that is aborted while it waits never asks, and the ones behind it still go on', async () => {
    const { confirm, answerNext, interrupt, asked } = setup();
    const abort = new AbortController();
    const first = confirm('npx eslint src');
    const waiting = confirm('npx vitest run', { signal: abort.signal });
    const last = confirm('npx eslint lib');

    await interrupt({ abort, call: waiting });
    await answerNext('always_allow');
    await Promise.all([first, last]);

    expect(asked()).toBe(1);
  });

  it('a question that is interrupted while it is open lets the next line go on', async () => {
    const { confirm, answerNext, interrupt, asked } = setup();
    const abort = new AbortController();
    const first = confirm('npx eslint src', { signal: abort.signal });
    const second = confirm('npx vitest run');

    await interrupt({ abort, call: first });
    await answerNext('approve');
    await second;

    expect(asked()).toBe(2);
  });
});

describe('queued commands a grant never answers', () => {
  it('`git worktree add` is asked about behind a grant, and nothing is kept for it', async () => {
    const { permissions, confirm, answerNext, requests } = setup(
      testPermissions({ allow: ['git *'] }, true),
    );
    const first = confirm('npx eslint src');
    const worktree = confirm('git worktree add ../wt');

    await answerNext('always_allow');
    await answerNext('approve');
    await Promise.all([first, worktree]);

    expect(requests).toHaveLength(2);
    expect(requests[1]?.concerns[0]?.argument).toBe('git worktree add ../wt');
    expect(permissions.kept).toEqual(['npx eslint *']);
  });

  it('a chain is asked about only for the commands the grant leaves uncovered', async () => {
    const { confirm, answerNext, requests } = setup();
    const first = confirm('npx eslint src');
    const chain = confirm('npx eslint lib && npx vitest run');

    await answerNext('always_allow');
    await answerNext('approve');
    await Promise.all([first, chain]);

    expect(requests).toHaveLength(2);
    expect(requests[1]?.concerns.map(({ argument }) => argument)).toEqual(['npx vitest run']);
  });

  it('a line queued before the mode became allow_all runs without a question', async () => {
    const { permissions, confirm, answerNext, asked } = setup();
    const first = confirm('npx eslint src');
    const second = confirm('npx vitest run');

    await vi.waitFor(() => expect(asked()).toBe(1));
    permissions.setMode('allow_all');
    await answerNext('approve');
    await Promise.all([first, second]);

    expect(asked()).toBe(1);
  });
});
