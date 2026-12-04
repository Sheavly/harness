import { listedConversation } from './conversations-world.fake.js';
import type { useFinderScenarios } from './finder-scenarios.fake.js';

/**
 * Test-only: a plain HTTP listener that answers as a server holding stored conversations `ids`
 * (oldest first, none running): the listing, every migration status as idle, and each migration
 * call, after `hold` settles, as `answer` (`migrated` unless given). A command pointed at it with `BACKEND_URL` and any
 * `BACKEND_TOKEN` migrates them, and a test controls when each call ends. `migrations()` lists the
 * ids whose migration was asked for, in order.
 */
export async function startMigrationServer(params: {
  scenarios: ReturnType<typeof useFinderScenarios>;
  ids: readonly string[];
  hold: Promise<void>;
  /** What each migration call answers (`migrated` unless given). */
  answer?: { outcome: 'migrated' | 'failed'; reason?: string };
}) {
  const { scenarios, ids, hold, answer = { outcome: 'migrated' } } = params;
  const listing = JSON.stringify({
    conversations: ids.map((id, at) => listedConversation({ id, at: at + 1 })),
  });
  const listener = await scenarios.listeners.start(async (request) => {
    if (request.method === 'QUERY') return { status: 200, body: listing };

    if (request.method === 'POST') {
      await hold;

      return { status: 200, body: JSON.stringify(answer) };
    }

    return { status: 200, body: JSON.stringify({ state: 'idle' }) };
  });

  return {
    url: listener.url,
    migrations: () =>
      listener
        .requests()
        .filter(({ method }) => method === 'POST')
        .map(({ path }) => path.split('/')[2] ?? ''),
  };
}
