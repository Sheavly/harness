import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { FORMAT_VERSION } from '@sheavly/storage/conversation-format/format-steps.helper';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from '../../testing/backend.fake.js';
import { locatedConversation } from '../../testing/pre-channel-conversation.fake.js';
import { useSubAgentRuns } from '../../testing/sub-agent-run.fake.js';

// A stored conversation whose format.json says a form newer than this program reads, or that cannot
// be read: the backend refuses it with one line, as the existing `storage_failed`, and touches nothing.

const runs = useSubAgentRuns();

/** Every file of `folder` with the hash of its bytes, to compare before and after a call. */
async function hashesOf(folder: string): Promise<Record<string, string>> {
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile());
  const pairs = await Promise.all(
    files.map(async (entry): Promise<[string, string]> => {
      const file = path.join(entry.parentPath, entry.name);
      const bytes = await readFile(file);

      return [path.relative(folder, file), createHash('sha256').update(bytes).digest('hex')];
    }),
  );

  return Object.fromEntries(pairs);
}

/** A closed conversation with `text` in its format.json, and a backend that opens it. */
async function plantedConversation(text: string) {
  const run = await runs.ranFirst();
  const home = path.join(run.base, 'home');
  const { conversation } = await locatedConversation({ home, id: run.id });

  await run.backend.conversations.close(run.id);
  await writeFile(path.join(conversation, 'format.json'), text);

  const backend = testBackend({
    home,
    workspace: path.join(run.base, 'project'),
    fetch: fakeFetch([]).fetch,
  });

  return { id: run.id, conversation, backend, before: await hashesOf(conversation) };
}

async function bodyOf(response: Response): Promise<{ code: string; message: string }> {
  const body: unknown = await response.json();
  const error =
    typeof body === 'object' && body !== null && 'error' in body ? body.error : undefined;

  return {
    code: typeof error === 'object' && error !== null && 'code' in error ? String(error.code) : '',
    message:
      typeof error === 'object' && error !== null && 'message' in error
        ? String(error.message)
        : '',
  };
}

describe('a stored conversation refused for its form', () => {
  it('is answered storage_failed with the one line when its version is newer, and left byte for byte', async () => {
    const { id, conversation, backend, before } = await plantedConversation('{"version":5}');
    const reopened = await backend.call(`/stored-conversations/${id}/reopen`, { method: 'POST' });
    const answer = await bodyOf(reopened);

    expect(reopened.status).toBe(507);
    expect(answer.code).toBe('storage_failed');
    expect(answer.message).toBe(
      `Conversation ${id} is stored in format 5, newer than the format ${String(FORMAT_VERSION)} this program reads: update the program to open it. It was not changed`,
    );
    expect(answer.message).not.toContain('/');
    expect(await hashesOf(conversation)).toEqual(before);
  });

  it('is answered the same by a second reopen, a migrate and a rename, and none changes it', async () => {
    const { id, conversation, backend, before } = await plantedConversation('{"version":5}');
    const calls = [
      () => backend.call(`/stored-conversations/${id}/reopen`, { method: 'POST' }),
      () => backend.call(`/stored-conversations/${id}/migrate`, { method: 'POST' }),
      () =>
        backend.call(`/stored-conversations/${id}/title`, { method: 'PUT', body: { title: 'x' } }),
    ];

    // One after the other: a call that arrives while another is running is refused as live.
    for (const call of calls) {
      const response = await call();

      expect(response.status).toBe(507);
      expect((await bodyOf(response)).code).toBe('storage_failed');
    }

    expect(await hashesOf(conversation)).toEqual(before);
  });

  it.each(['not json at all', '{"version":-1}'])(
    'is answered storage_failed with the one line for a version file that cannot be read: %s',
    async (text) => {
      const { id, conversation, backend, before } = await plantedConversation(text);
      const reopened = await backend.call(`/stored-conversations/${id}/reopen`, { method: 'POST' });
      const answer = await bodyOf(reopened);

      expect(reopened.status).toBe(507);
      expect(answer.message).toBe(
        `Conversation ${id} has a format.json that cannot be read, so it was not opened and nothing was changed: repair or remove that file`,
      );
      expect(await hashesOf(conversation)).toEqual(before);
    },
  );

  it('is still listed, and can be deleted', async () => {
    const { id, backend } = await plantedConversation('{"version":5}');
    const listed = await backend.call('/stored-conversations', { method: 'QUERY', body: {} });
    const removed = await backend.call(`/stored-conversations/${id}`, { method: 'DELETE' });

    expect(JSON.stringify(await listed.json())).toContain(id);
    expect(removed.status).toBe(204);
  });
});
