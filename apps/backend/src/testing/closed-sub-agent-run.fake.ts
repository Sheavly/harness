import { readdir } from 'node:fs/promises';
import path from 'node:path';
import { locatedConversation } from './pre-channel-conversation.fake.js';
import type { useSubAgentRuns } from './sub-agent-run.fake.js';

/**
 * Test-only: a run that has ended with its backend closed, its folders on disk, and the files a test
 * changes before a reopen: the main history and the one sub-agent's history.
 */
export async function closedSubAgentRun(runs: ReturnType<typeof useSubAgentRuns>) {
  const run = await runs.ranFirst();

  await run.backend.conversations.close(run.id);

  const home = path.join(run.base, 'home');
  const { conversation } = await locatedConversation({ home, id: run.id });
  const [agent] = await readdir(path.join(conversation, 'agents'));

  if (!agent) throw new Error('the run left no sub-agent history');

  return {
    run,
    home,
    conversation,
    mainHistory: path.join(conversation, 'history.jsonl'),
    agentHistory: path.join(conversation, 'agents', agent),
  };
}
