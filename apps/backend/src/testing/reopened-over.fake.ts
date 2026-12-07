import path from 'node:path';
import { fakeFetch } from '@sheavly/testing/fetch/fake-fetch.fake';
import { testBackend } from './backend.fake.js';
import { closedSubAgentRun } from './closed-sub-agent-run.fake.js';
import { cutBeforeFirstNotice } from './old-notice-history.fake.js';
import type { useSubAgentRuns } from './sub-agent-run.fake.js';

/**
 * Test-only: a new backend over the folders of a closed run, which answers every call and keeps the
 * body of each request it was sent, with the conversation reopened on it: the status of the reopen
 * and the messages it then holds.
 */
export async function reopenedOver(params: { home: string; base: string; id: string }) {
  const sent: string[] = [];
  const backend = testBackend({
    home: params.home,
    workspace: path.join(params.base, 'project'),
    fetch: async (input, init) => {
      sent.push(await new Request(input, init).text());

      return fakeFetch([
        { type: 'response.output_text.delta', delta: 'ok' },
        { type: 'response.completed', response: { usage: { input_tokens: 1, output_tokens: 1 } } },
      ]).fetch(input, init);
    },
  });

  const reopened = await backend.call(`/stored-conversations/${params.id}/reopen`, {
    method: 'POST',
  });
  const messages = await (await backend.call(`/conversations/${params.id}/messages`)).text();

  return { backend, sent, status: reopened.status, messages };
}

/** Test-only: a run that has ended and been closed, with the report its sub-agent owes cut from the main history. */
export async function runOwingAReport(runs: ReturnType<typeof useSubAgentRuns>) {
  const closed = await closedSubAgentRun(runs);

  await cutBeforeFirstNotice({ file: closed.mainHistory });

  return {
    ...closed,
    session: path.basename(closed.agentHistory).replace('.history.jsonl', ''),
  };
}

/** Test-only: `reopenedOver` for a run `runOwingAReport` made. */
export async function reopenedOwing(owing: Awaited<ReturnType<typeof runOwingAReport>>) {
  return reopenedOver({ home: owing.home, base: owing.run.base, id: owing.run.id });
}
