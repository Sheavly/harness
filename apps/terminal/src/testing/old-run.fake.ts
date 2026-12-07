import { writeFile } from 'node:fs/promises';
import { story } from '@sheavly/runtime/testing/pre-channel-story.fake';
import { asSse } from '../replay/legacy-stream/testing/stream.fake.js';
import type { WorkbookStore } from '../workbook/store.service.js';
import type { RunId } from '../workbook/workbook.types.js';
import { runId } from '../workbook/workbook.utils.js';

/** The files a run saved with the old stream holds that conversion reads, by what to leave out. */
type OldRunOptions = {
  /** The prompt's name: the run's folder is `<number>-<prompt>`. */
  prompt: string;
  /** Leave `messages.json` out, as a run that never finished is. */
  withoutMessages?: boolean;
  /** Write this instead of the stream's bytes. */
  stream?: string;
};

/**
 * Test-only: a run saved before channels, in `store`'s `runs/`: `sessions.sse` holds the bytes of an
 * old stream (a main agent that starts a sub-agent and a command and runs a second queued prompt,
 * `story` of the runtime's fakes), `messages.json` its conversation, `run.json` what ran, and
 * `events.jsonl` and `transcript.txt` what the checks and a person read. A converted run must
 * leave every one of them as it was.
 */
export async function saveOldRun(params: {
  store: WorkbookStore;
  options: OldRunOptions;
}): Promise<RunId> {
  const { store, options } = params;
  const paths = await store.beginRun({ id: (number) => runId({ number, prompt: options.prompt }) });
  const { entries, history } = story();

  await writeFile(paths.sessions, options.stream ?? asSse(entries));
  await writeFile(paths.events, '{"seq":0,"type":"turn_end","turn":1,"stopReason":"end_turn"}\n');
  await writeFile(paths.transcript, 'a transcript\n');
  await writeFile(
    paths.meta,
    `${JSON.stringify({
      id: paths.id,
      prompt: options.prompt,
      text: 'first prompt',
      startedAt: 0,
      adapter: 'openai',
      model: 'fake',
      workspace: '/tmp/x',
      mainSession: 'session-main',
    })}\n`,
  );

  if (options.withoutMessages !== true) {
    await writeFile(paths.messages, `${JSON.stringify(history.map(({ entry }) => entry))}\n`);
  }

  return paths.id;
}
