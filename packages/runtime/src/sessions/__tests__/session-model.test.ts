import { describe, expect, it } from 'vitest';
import { modelIdSchema } from '@sheavly/protocol/model/model.validator';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import { SessionError } from '../../errors/sessions.errors.js';
import { reopenedFromChannels } from '../../testing/reopened-conversation.fake.js';
import { STARTED_BY } from '../../testing/sessions.fake.js';
import { treeConversation } from '../../testing/tree-conversation.fake.js';
import { SessionRegistry } from '../sessions.service.js';
import type { SessionUpdate } from '../sessions.types.js';

const ASTRA = modelIdSchema.parse('4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a31');
const BORA = modelIdSchema.parse('9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b72');

/** A main session with a sub-agent, and every `session_model` update from now on. */
function agents() {
  const sessions = new SessionRegistry();
  const main = sessions.startMain({ title: 'Chat' });
  const child = sessions.startChild({
    parentId: main.id,
    startedByCall: STARTED_BY,
    title: 'Agent',
  });
  const models: { session: string; modelId: string }[] = [];

  sessions.subscribe((update: SessionUpdate) => {
    if (update.type === 'session_model') {
      models.push({ session: update.session.id, modelId: update.modelId });
    }
  });

  return { sessions, main, child, models };
}

describe('a session’s model', () => {
  it('is recorded on the session and announced, at its start and at each switch', () => {
    const { sessions, main, models } = agents();

    expect(sessions.get(main.id)?.modelId).toBeUndefined();

    sessions.setModel({ id: main.id, modelId: ASTRA });
    sessions.setModel({ id: main.id, modelId: BORA });

    expect(sessions.get(main.id)?.modelId).toBe(BORA);
    expect(models).toEqual([
      { session: main.id, modelId: ASTRA },
      { session: main.id, modelId: BORA },
    ]);
  });

  it('can be given when a sub-agent starts, so the node and the start announcement already carry it', () => {
    const sessions = new SessionRegistry();
    const main = sessions.startMain({ title: 'Chat' });
    const started: { modelId?: string | undefined; effort?: string | undefined }[] = [];

    sessions.subscribe((update: SessionUpdate) => {
      if (update.type === 'session_started' && 'parentId' in update.session) {
        started.push({ modelId: update.session.modelId, effort: update.session.effort });
      }
    });

    const child = sessions.startChild({
      parentId: main.id,
      startedByCall: STARTED_BY,
      title: 'Agent',
      model: { modelId: BORA, effort: 'low' },
    });

    expect(started).toEqual([{ modelId: BORA, effort: 'low' }]);
    expect(sessions.get(child.id)).toMatchObject({ modelId: BORA, effort: 'low' });
    // The main session is not touched, and a child with no model starts with none.
    expect(sessions.get(main.id)?.modelId).toBeUndefined();
    expect(
      sessions.get(
        sessions.startChild({ parentId: main.id, startedByCall: STARTED_BY, title: 'Plain' }).id,
      )?.modelId,
    ).toBeUndefined();
  });

  it('is one session’s: a sub-agent’s model never moves the main session’s, nor the reverse', () => {
    const { sessions, main, child, models } = agents();

    sessions.setModel({ id: main.id, modelId: ASTRA });
    sessions.setModel({ id: child.id, modelId: BORA });

    expect(sessions.get(main.id)?.modelId).toBe(ASTRA);
    expect(sessions.get(child.id)?.modelId).toBe(BORA);

    sessions.setModel({ id: main.id, modelId: BORA });

    expect(sessions.get(child.id)?.modelId).toBe(BORA);
    expect(models.map((m) => m.session)).toEqual([main.id, child.id, main.id]);
  });

  it('is not announced again when it is already that model', () => {
    const { sessions, main, models } = agents();

    sessions.setModel({ id: main.id, modelId: ASTRA });
    sessions.setModel({ id: main.id, modelId: ASTRA });

    expect(models).toHaveLength(1);
  });

  it('announces effort changes on the same model and keeps each session’s effort separate', () => {
    const { sessions, main, child, models } = agents();

    sessions.setModel({ id: main.id, modelId: ASTRA, effort: 'high' });
    sessions.setModel({ id: child.id, modelId: ASTRA, effort: 'low' });
    sessions.setModel({ id: main.id, modelId: ASTRA, effort: 'extreme' });
    sessions.setModel({ id: main.id, modelId: ASTRA, effort: 'extreme' });
    expect(models).toHaveLength(3);
    expect(sessions.get(main.id)?.effort).toBe('extreme');
    expect(sessions.get(child.id)?.effort).toBe('low');
  });

  it('can change while a session is idle between prompts, but not once it has ended', () => {
    const { sessions, main, child } = agents();

    sessions.idle({ id: main.id, outcome: 'completed' });
    sessions.setModel({ id: main.id, modelId: ASTRA });
    expect(sessions.get(main.id)?.modelId).toBe(ASTRA);

    sessions.end({ id: child.id, state: 'completed' });
    expect(() => sessions.setModel({ id: child.id, modelId: ASTRA })).toThrow(SessionError);
    expect(() => sessions.setModel({ id: child.id, modelId: ASTRA })).toThrow('has ended');
    expect(sessions.get(child.id)?.modelId).toBeUndefined();
  });

  it('refuses a session nobody started', () => {
    const { sessions } = agents();

    expect(() =>
      sessions.setModel({ id: sessionIdSchema.parse('nobody'), modelId: ASTRA }),
    ).toThrow('Unknown session nobody');
  });
});

describe('a session’s model in a stored conversation', () => {
  it('is back after a restore from the channels: each session’s own model, the last one it was switched to', async () => {
    const world = treeConversation();
    const { sessions, main } = world;
    const child = sessions.startChild({
      parentId: main.id,
      startedByCall: STARTED_BY,
      title: 'Agent',
    });

    sessions.setModel({ id: main.id, modelId: ASTRA });
    sessions.setModel({ id: child.id, modelId: BORA });
    // The main session switches later: its last model comes back, the child's is not touched.
    sessions.setModel({ id: main.id, modelId: BORA });
    sessions.setModel({ id: main.id, modelId: ASTRA });

    const second = await reopenedFromChannels(world);

    expect(second.get(main.id)?.modelId).toBe(ASTRA);
    expect(second.get(child.id)?.modelId).toBe(BORA);
  });
});
