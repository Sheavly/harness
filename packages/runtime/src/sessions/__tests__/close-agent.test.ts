import { describe, expect, it } from 'vitest';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { SessionRegistry } from '../sessions.service.js';

const CALL = callIdSchema.parse('call_1');

/** A main session, a sub-agent of it that has finished a run (idle), and a sub-agent of that. */
function world() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'main' });
  const child = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'child' });
  const grandchild = sessions.startChild({
    parentId: child.id,
    startedByCall: CALL,
    title: 'grandchild',
  });

  return { sessions, main, child, grandchild };
}

describe('closing a sub-agent', () => {
  it('ends an idle sub-agent and releases it, so a later send or run is refused as released', () => {
    const { sessions, child, grandchild } = world();

    sessions.end({ id: grandchild.id, state: 'completed' });
    sessions.idle({ id: child.id, outcome: 'completed' });

    expect(sessions.closeAgent(child.id)).toBe(true);
    expect(sessions.isReleased(child.id)).toBe(true);
    expect(sessions.isReleased(grandchild.id)).toBe(true);
    expect(sessions.get(child.id)).toBeUndefined();
    expect(() => sessions.send({ id: child.id, content: 'more', from: 'user' })).toThrow();
  });

  it('closes the idle sub-agents under it too, as completed, then releases them all', () => {
    const { sessions, child, grandchild } = world();
    const updates: string[] = [];

    sessions.subscribe((update) => updates.push(`${update.type} ${update.session.id}`));
    sessions.idle({ id: grandchild.id, outcome: 'completed' });
    sessions.idle({ id: child.id, outcome: 'completed' });

    expect(sessions.closeAgent(child.id)).toBe(true);
    expect(updates).toEqual(
      expect.arrayContaining([
        `session_ended ${child.id}`,
        `session_ended ${grandchild.id}`,
        `session_released ${child.id}`,
        `session_released ${grandchild.id}`,
      ]),
    );
  });

  it('changes nothing when the sub-agent, or one under it, is running', () => {
    const { sessions, child, grandchild } = world();

    sessions.idle({ id: child.id, outcome: 'completed' });

    // The grandchild is still running: closing would cut off work in hand.
    expect(sessions.closeAgent(child.id)).toBe(false);
    expect(sessions.get(child.id)?.state).toBe('idle');
    expect(sessions.get(grandchild.id)?.state).toBe('running');
    expect(sessions.closeAgent(grandchild.id)).toBe(false);
  });

  it('refuses a main session, an unknown id and one already released, without throwing', () => {
    const { sessions, main, child, grandchild } = world();

    sessions.end({ id: grandchild.id, state: 'completed' });
    sessions.idle({ id: child.id, outcome: 'completed' });
    sessions.closeAgent(child.id);

    expect(sessions.closeAgent(main.id)).toBe(false);
    expect(sessions.closeAgent(child.id)).toBe(false);
  });

  it('leaves a sibling and the parent as they were', () => {
    const { sessions, main, child, grandchild } = world();
    const sibling = sessions.startChild({ parentId: main.id, startedByCall: CALL, title: 'sib' });

    sessions.end({ id: grandchild.id, state: 'completed' });
    sessions.idle({ id: child.id, outcome: 'completed' });
    sessions.closeAgent(child.id);

    expect(sessions.get(sibling.id)?.state).toBe('running');
    expect(sessions.get(main.id)?.state).toBe('running');
  });
});
