import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CONTEXT_WINDOW } from '@sheavly/protocol/model/model.constants';
import { testBackend } from '../../testing/backend.fake.js';
import { seedModel } from '../../testing/seed-model.fake.js';

// The window a status line can show before any model call, on the real backend with its real
// settings and its real usage channel: the one the backend will use, which only it knows.

const MODEL_WINDOW = 128_000;
const OVERRIDE = 40_000;

/**
 * The usage of a fresh conversation of a backend, in a folder of its own that is removed after,
 * whose settings are `env` and whose model has `contextWindow`.
 */
async function freshUsage(params: { env?: Record<string, string>; contextWindow?: number }) {
  const base = await mkdtemp(path.join(tmpdir(), 'usage-window-'));
  const backend = testBackend({
    home: path.join(base, 'home'),
    workspace: path.join(base, 'project'),
    ...(params.env && { env: params.env }),
  });

  try {
    await mkdir(path.join(base, 'project'));
    await seedModel({
      backend,
      ...(params.contextWindow && { contextWindow: params.contextWindow }),
    });

    const { id } = await backend.client.call('startConversation', { body: {} });

    return await backend.client.call('getUsage', { id });
  } finally {
    await backend.conversations.closeAll();
    await rm(base, { recursive: true, force: true });
  }
}

describe('the window of a conversation that has made no call', () => {
  it('is the backend’s setting when one is set, whatever the model’s own', async () => {
    const usage = await freshUsage({
      env: { CONTEXT_WINDOW: String(OVERRIDE) },
      contextWindow: MODEL_WINDOW,
    });

    expect(usage.total.calls).toBe(0);
    expect(usage.nodes).toMatchObject([{ calls: 0, context: { window: OVERRIDE } }]);
    expect(usage.nodes[0]?.context).not.toHaveProperty('used');
  });

  it('is the model’s own window without a setting', async () => {
    const usage = await freshUsage({ contextWindow: MODEL_WINDOW });

    expect(usage.total.calls).toBe(0);
    expect(usage.nodes).toMatchObject([{ calls: 0, context: { window: MODEL_WINDOW } }]);
  });

  it('is the default for a model that sets none', async () => {
    const usage = await freshUsage({});

    expect(usage.nodes).toMatchObject([{ calls: 0, context: { window: DEFAULT_CONTEXT_WINDOW } }]);
  });
});
