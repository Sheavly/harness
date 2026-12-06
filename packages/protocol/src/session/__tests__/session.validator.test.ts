import { describe, expect, it } from 'vitest';
import { sessionInfoSchema } from '../session.validator.js';

const SESSION = {
  id: 'child',
  parentId: 'main',
  startedByCall: 'start-call',
  rootId: 'main',
  depth: 2,
  title: 'Update ESLint rules',
  state: 'running',
  startedAt: 1,
};
const MAIN = { id: 'main', rootId: 'main', depth: 1, title: 'Chat', state: 'idle', startedAt: 0 };

describe('sessionInfoSchema', () => {
  it('accepts a snapshot with its status, outcome, end and model', () => {
    const snapshots = [
      SESSION,
      { ...SESSION, status: 'editing core' },
      { ...SESSION, state: 'idle', lastOutcome: 'completed' },
      { ...SESSION, lastOutcome: 'interrupted' },
      { ...SESSION, state: 'failed', endedAt: 3, lastOutcome: 'failed' },
    ];

    for (const snapshot of snapshots) expect(sessionInfoSchema.parse(snapshot)).toEqual(snapshot);
  });

  it('rejects a last outcome that is not how a run ends', () => {
    const idle = (lastOutcome: string) => ({ ...SESSION, state: 'idle', lastOutcome });

    expect(sessionInfoSchema.safeParse(idle('max_turns')).success).toBe(true);
    expect(sessionInfoSchema.safeParse(idle('idle')).success).toBe(false);
    expect(sessionInfoSchema.safeParse(idle('running')).success).toBe(false);
  });

  it('rejects an unknown state and a depth below 1', () => {
    expect(sessionInfoSchema.safeParse({ ...SESSION, state: 'paused' }).success).toBe(false);
    expect(sessionInfoSchema.safeParse({ ...SESSION, depth: 0 }).success).toBe(false);
  });

  it('tells the main session from a sub-agent: only a sub-agent has a parent and the call that started it', () => {
    const { startedByCall: _call, ...noCall } = SESSION;
    const { parentId: _parent, ...noParent } = SESSION;

    expect(sessionInfoSchema.safeParse(MAIN).success).toBe(true);
    expect(sessionInfoSchema.safeParse(SESSION).success).toBe(true);

    // A sub-agent floats free without its parent, or without the call that started it.
    expect(sessionInfoSchema.safeParse(noCall).success).toBe(false);
    expect(sessionInfoSchema.safeParse(noParent).success).toBe(false);
    // The main session is started by a prompt: no parent, no call, and always depth 1.
    expect(sessionInfoSchema.safeParse({ ...MAIN, parentId: 'x' }).success).toBe(false);
    expect(sessionInfoSchema.safeParse({ ...MAIN, depth: 2 }).success).toBe(false);
    expect(sessionInfoSchema.safeParse({ ...SESSION, depth: 1 }).success).toBe(false);
  });
});
