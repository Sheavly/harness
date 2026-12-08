import { stripVTControlCharacters } from 'node:util';
import { itemEventSchema } from '@sheavly/protocol/item/item.validator';
import { feedItems } from '../../chat/testing/feed-items.fake.js';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { itemFeed, itemIdOf } from '../../testing/item-feed.fake.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import type { Palette } from '../../theme/theme.types.js';
import type { ChatItem } from '../../transcript/transcript.types.js';
import { TranscriptSink } from '../transcript-sink.service.js';
import { harnessColumns } from '../view.utils.js';

/** How the sub-agent of the session ends: its task and its card say so. */
type Ending = 'completed' | 'failed' | 'interrupted';

const item = (body: object): ChatItem => ({
  type: 'item_event',
  event: itemEventSchema.parse(body),
});

/** A `read_file` step of 40 lines of a file of 420, as the loop's item says it. */
function readStep(params: { n: number; path: string; description: string }): ChatItem {
  const { n, path, description } = params;
  const content = Array.from({ length: 40 }, (_, index) => `line ${index + 1} of ${path}`);

  return item({
    type: 'item_completed',
    item: {
      kind: 'tool_call',
      id: itemIdOf(n),
      callId: `c${n}`,
      name: 'read_file',
      description,
      turn: 0,
      input: { path },
      result: {
        isError: false,
        durationMs: 40,
        content: content.join('\n'),
        artifacts: [
          { kind: 'file_read', path, startLine: 1, endLine: 40, totalLines: 420, whole: false },
        ],
      },
      reason: 'completed',
    },
  });
}

/** A `run_command` step that exited with `exitCode`, for the row a failed command draws. */
function failedCommand(params: { n: number; command: string }): ChatItem {
  const { n, command } = params;

  return item({
    type: 'item_completed',
    item: {
      kind: 'tool_call',
      id: itemIdOf(n),
      callId: `c${n}`,
      name: 'run_command',
      description: 'Run the checks',
      turn: 0,
      input: { command },
      result: {
        isError: false,
        durationMs: 8200,
        content: `$ ${command}\n[exit code 9]\nboom`,
        artifacts: [{ kind: 'tool_outcome', status: 'exited', exitCode: 9 }],
      },
      reason: 'completed',
    },
  });
}

/** The task a sub-agent ran as, finished the way `ending` says. */
function finishedTask(ending: Ending) {
  const task = {
    id: 't1',
    callId: 'c3',
    command: 'sub-agent: Sleep 10 seconds',
    description: 'Sleep 10 seconds',
    kind: 'agent',
    startedAt: 1000,
    endedAt: 12_500,
  };

  if (ending === 'completed') {
    return { ...task, status: 'completed', exitCode: 0, output: 'done' };
  }

  if (ending === 'failed') {
    return { ...task, status: 'failed', exitCode: 1, output: '', error: 'provider overloaded' };
  }

  return { ...task, status: 'cancelled', output: '' };
}

/**
 * Test-only: the owner's session as the feed tells it (a message, three hooks' context, two file
 * reads, a sub-agent that sleeps and its end, two replies). `long` makes a path and a failed
 * command too long for any width and the second reply carry a long word and a code block.
 */
export function ownerSessionItems(params: { ending?: Ending; long?: boolean } = {}): ChatItem[] {
  const { ending = 'completed', long = false } = params;
  const feed = feedItems();
  const title = 'Sleep 10 seconds';
  const final = long
    ? `${'unbreakable'.repeat(14)} and a long sentence that has to wrap on every narrow screen.\n\n\`\`\`ts\nconst line = "${'x'.repeat(130)}";\n\`\`\`\n\n- first item\n- second item that is long enough to wrap on a narrow screen`
    : 'The sub-agent finished after about eleven seconds and reported back.\n\n- docs/overview.md describes the layers\n- docs/vision.md describes where the harness is going';

  return [
    feed.event({ seq: 0, type: 'context_added', hook: 'agents-md', content: 'x'.repeat(5301) }),
    feed.event({ seq: 0, type: 'context_added', hook: 'skills', content: 'x'.repeat(6003) }),
    readStep({
      n: 1,
      path: `docs/${long ? 'a/very/long/path/'.repeat(5) : ''}overview.md`,
      description: 'Read overview doc',
    }),
    readStep({ n: 2, path: 'docs/vision.md', description: 'Read vision doc' }),
    ...(long ? [failedCommand({ n: 6, command: `npm run check -- ${'--flag '.repeat(30)}` })] : []),
    feed.card('started', { node: 'worker', title, spawnedBy: 'c3' }),
    itemFeed.toolDone({
      n: 3,
      callId: 'c3',
      name: 'start_agent',
      description: 'Sub-agent that sleeps 10 seconds',
      launched: true,
      taskId: 't1',
    }),
    itemFeed.messageDone({
      n: 4,
      text: "The sleep sub-agent is still running, so I'm waiting for its report.",
    }),
    feed.card('ended', {
      node: 'worker',
      title,
      // The node's state folds an interrupted run into `completed`; its outcome keeps it apart.
      state: ending === 'failed' ? 'failed' : 'completed',
      outcome: ending,
    }),
    feed.event({ seq: 50, type: 'task_completed', task: finishedTask(ending) } as never),
    itemFeed.messageDone({ n: 5, text: final }),
    feed.done(),
  ];
}

/**
 * Test-only: `items` drawn through the chat's own pipeline (the `Renderer` in the chat look at the
 * width the screen gives it, and the `TranscriptSink`) onto a view `columns` wide, after the user's
 * message. `rows` are the lines as printed, `plain` without styling. `sinkColumns` is the width
 * the sink wraps to when it is not `columns` (a very wide one leaves what the look cut as it is).
 */
export function drawnSession(params: {
  columns: number;
  items: ChatItem[];
  palette?: Palette;
  sinkColumns?: number;
}) {
  const { columns, items, palette = defaultPalette, sinkColumns = columns } = params;
  const rows: string[] = [];
  const sink = new TranscriptSink({
    columns: sinkColumns,
    palette,
    print: (line) => void rows.push(line),
    setLive: () => undefined,
    requestRender: () => undefined,
  });
  const renderer = new Renderer(
    sink.write,
    createChatLook({ palette, columns: () => harnessColumns(columns) }),
    sink.reply,
  );

  sink.echo('Hello read a few files and then start a sub agent that sleeps for 10 seconds');
  for (const drawn of items) renderer.item(drawn);
  sink.flush();

  return { rows, plain: rows.map((row) => stripVTControlCharacters(row)) };
}
