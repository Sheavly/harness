import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { useFixedClock } from '@sheavly/testing/clock/fixed-clock.fake';
import { describe, expect, it } from 'vitest';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { ApprovalWaits } from '../approval-waits.service.js';
import { createChatLook } from '../chat-look.utils.js';

const clock = useFixedClock();
const approval = approvalIdSchema.parse('approval-1');
const call = callIdSchema.parse('c1');

/** A step the loop timed at `durationMs`, which counts the time its approval waited. */
const step = (durationMs: number) =>
  itemFeed.toolDone({ n: 1, callId: 'c1', result: { content: 'ok', durationMs } });

const setup = () => itemRenderer(createChatLook({ columns: () => 100 }));

describe('ApprovalWaits', () => {
  it('counts from the moment the approval was shown to the moment it was answered', () => {
    const waits = new ApprovalWaits();

    waits.asked({ id: approval, callId: call });
    clock.advance(10_000);
    waits.settled(approval);
    clock.advance(500);

    expect(waits.take(call)).toBe(10_000);
    expect(waits.take(call)).toBe(0);
  });

  it('keeps the first answer and the first showing of an approval', () => {
    const waits = new ApprovalWaits();

    waits.asked({ id: approval, callId: call });
    clock.advance(1000);
    waits.asked({ id: approval, callId: call });
    clock.advance(1000);
    waits.settled(approval);
    clock.advance(5000);
    waits.settled(approval);

    expect(waits.take(call)).toBe(2000);
  });

  it('counts an approval still open when the result comes up to that moment, as a call given up', () => {
    const waits = new ApprovalWaits();

    waits.asked({ id: approval, callId: call });
    clock.advance(3000);

    expect(waits.take(call)).toBe(3000);
    // And is closed: a late answer adds nothing.
    clock.advance(1000);
    waits.settled(approval);
    expect(waits.take(call)).toBe(0);
  });

  it('sums the waits of one call and keeps calls apart', () => {
    const waits = new ApprovalWaits();
    const other = callIdSchema.parse('c2');

    waits.asked({ id: approval, callId: call });
    clock.advance(1000);
    waits.settled(approval);
    waits.asked({ id: approvalIdSchema.parse('approval-2'), callId: call });
    clock.advance(2000);
    waits.settled(approvalIdSchema.parse('approval-2'));

    expect(waits.take(other)).toBe(0);
    expect(waits.take(call)).toBe(3000);
  });
});

describe('a step’s time leaves out the time spent answering its approval', () => {
  it('shows the run time, 0.2 s, of a call that waited 10 s for the answer', () => {
    const { hear, out, renderer } = setup();

    renderer.approvalWaits.asked({ id: approval, callId: call });
    clock.advance(10_000);
    renderer.approvalWaits.settled(approval);
    hear(step(10_200));

    expect(out()).toContain('✓ 2 chars · 0.2s');
  });

  it('shows the time as it is for a call with no approval, and one a grant let run at once', () => {
    const { hear, out } = setup();

    hear(step(4300));

    expect(out()).toContain('· 4.3s');
  });

  it('shows 0.0 s for a call that was denied, whose time was only the wait', () => {
    const { hear, out, renderer } = setup();

    renderer.approvalWaits.asked({ id: approval, callId: call });
    clock.advance(6000);
    renderer.approvalWaits.settled(approval);
    hear(step(6000));

    expect(out()).toContain('· 0.0s');
  });

  it('never shows a negative time when the local wait is a little longer than the loop’s', () => {
    const { hear, out, renderer } = setup();

    renderer.approvalWaits.asked({ id: approval, callId: call });
    clock.advance(6010);
    renderer.approvalWaits.settled(approval);
    hear(step(6000));

    expect(out()).toContain('· 0.0s');
  });

  it('applies to the stream of events as well as to the stream of items', () => {
    const { out, renderer } = setup();

    renderer.approvalWaits.asked({ id: approval, callId: call });
    clock.advance(10_000);
    renderer.approvalWaits.settled(approval);
    renderer.event({
      seq: 1,
      type: 'tool_result',
      call: { id: call, name: 'run_command', input: { command: 'c1' } },
      description: 'Run',
      message: { role: 'tool', toolCallId: call, content: 'ok', isError: false },
      durationMs: 10_300,
    });

    expect(out()).toContain('✓ 2 chars · 0.3s');
  });
});
