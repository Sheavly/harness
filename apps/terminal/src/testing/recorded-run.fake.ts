import { readFile } from 'node:fs/promises';
import { z } from 'zod';
import { commandClosed, commandOpened, outputText } from '@sheavly/client/testing/frames.fake';
import { channelEntrySchema } from '@sheavly/protocol/channel/channel.validator';
import { messageIdSchema } from '@sheavly/protocol/message/message.validator';
import { treeChannelEntrySchema } from '@sheavly/protocol/tree/tree.validator';
import { PROMPT_MESSAGE } from '../chat/testing/prompt-answers.fake.js';
import type { WorkbookStore } from '../workbook/store.service.js';
import { runWorkbook } from '../workbook/run.helper.js';
import { childNode } from './tree-feed.fake.js';
import { replyItem, scriptedBackend, toolCallItem } from './workbook-backend.fake.js';
import { fakeRunRequest } from './workbook-run.fake.js';

const HELPER_MESSAGE = messageIdSchema.parse('00000000-0000-4000-8000-0000000000ee');
const RESULT = { content: 'ok', isError: false, durationMs: 3 };

/** A line of a run's `channels.jsonl` is an entry of a node's channel or of the tree's. */
const entrySchema = z.union([channelEntrySchema, treeChannelEntrySchema]);

/**
 * Test-only: a workbook run, on a scripted backend that, while its one prompt runs, has the main
 * agent reply and start a sub-agent and a command, each with its own channel, has an approval asked
 * and answered, and ends the run (or fails it with `fails`). The test's file replaces `connectBackend`
 * and Git, as every workbook run test does; `environment` is what `useWorkbookRunEnvironment` made.
 * It gives the run's store and result, `channels.jsonl` as lines and as the entries they are.
 */
export async function recordedRun(params: {
  environment: { store: () => Promise<WorkbookStore> };
  fails?: boolean;
  /** The main agent's tool result is one the channel left out, as too large to keep. */
  omitted?: boolean;
}) {
  const store = await params.environment.store();

  scriptedBackend({
    store,
    onPrompt: (world, text) => {
      const { tree, nodes, main } = world;
      const helper = nodes.of('a2');
      const command = nodes.of('c3');

      tree.promptStarted({ text, messageId: PROMPT_MESSAGE });
      world.start(text);
      main.item({ item: replyItem({ n: 1, text: 'Looking.' }) });
      tree.opened(childNode({ id: 'a2', kind: 'agent' }));
      helper.opened();
      helper.runStarted({ cause: 'prompt', messageId: HELPER_MESSAGE, text: 'Look around' });
      helper.item({ item: replyItem({ n: 2, text: 'Found a.ts.' }) });
      helper.closed();
      tree.closed(childNode({ id: 'a2', kind: 'agent', state: 'completed' }));
      tree.opened(childNode({ id: 'c3', kind: 'command' }));
      command.raw(commandOpened('c3'));
      command.raw(outputText({ name: 'c3', offset: 0, text: 'built\n' }));
      command.raw(commandClosed({ name: 'c3', bytes: 6 }));
      command.completed();
      tree.closed(childNode({ id: 'c3', kind: 'command', state: 'completed' }));
      tree.asked({ id: 'approval-1' });
      tree.answered({ id: 'approval-1' });
      main.item({
        item: toolCallItem({
          n: 3,
          callId: 'c1',
          end: params.omitted ? { omitted: { result: 90_000 } } : { result: RESULT },
        }),
      });

      if (params.fails) world.fail('model fell over');
      else world.finish();
    },
  });

  const result = await runWorkbook({
    store,
    request: fakeRunRequest('Build it with a helper and a command'),
  });
  const lines = (await readFile(store.paths(result.id).channels, 'utf8'))
    .split('\n')
    .filter(Boolean);

  return {
    store,
    result,
    lines,
    entries: lines.map((line) => entrySchema.parse(JSON.parse(line))),
  };
}
