import { inspect } from 'node:util';
import { describe, expect, it } from 'vitest';
import { collect } from '@sheavly/testing/fetch/fake-fetch.fake';
import { textFilesOf } from '../../../testing/text-files.fake.js';
import { strictStreamEntries } from '../stream-form-lines.helper.js';

const MODEL = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30';
const SESSION = '7c3e1a90-2b4d-4e6f-8a1c-3d5e7f9b0a12';

const streamOf = (lines: readonly unknown[]) =>
  textFilesOf({
    files: { 'stream.jsonl': `${lines.map((line) => JSON.stringify(line)).join('\n')}\n` },
  });

describe('a stream.jsonl written by the earlier releases', () => {
  it('is read with its mode as the effort, so a conversation from before the rename can be reopened', async () => {
    const session = {
      id: SESSION,
      rootId: SESSION,
      depth: 1,
      title: 'Chat',
      state: 'running',
      startedAt: 1,
      modelId: MODEL,
    };
    const line = (effort: Record<string, string>) => ({
      seq: 0,
      sessionId: SESSION,
      kind: 'update',
      update: {
        type: 'session_model',
        session: { ...session, ...effort },
        modelId: MODEL,
        ...effort,
      },
      at: 2,
    });

    expect(await collect(strictStreamEntries(streamOf([line({ mode: 'high' })])))).toEqual([
      line({ effort: 'high' }),
    ]);
  });

  it('mixes old task entries with current ones, and refuses one that matches no shape without showing it', async () => {
    const task = {
      id: 'task-1',
      command: 'echo done',
      description: 'Say done',
      status: 'running',
      startedAt: 1,
      output: '',
    };
    const line = (seq: number, taskInfo: Record<string, unknown>) => ({
      seq,
      sessionId: SESSION,
      kind: 'task',
      update: { type: 'task_started', task: taskInfo },
      at: 2,
    });

    expect(
      await collect(
        strictStreamEntries(streamOf([line(0, task), line(1, { ...task, kind: 'service' })])),
      ),
    ).toEqual([line(0, { ...task, kind: 'task' }), line(1, { ...task, kind: 'service' })]);

    const failure = await collect(
      strictStreamEntries(streamOf([line(0, { ...task, kind: 'PRIVATE-KIND' })])),
    ).then(
      () => undefined,
      (caughtError: unknown) => caughtError,
    );

    expect(failure).toBeInstanceOf(Error);
    expect(inspect(failure, { depth: 6 })).not.toContain('PRIVATE-KIND');
  });
});
