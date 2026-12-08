import { z } from 'zod';
import type { ConversationFiles, FormatStep } from '@sheavly/core/store/format.types';
import { logOf, newChannel } from '@sheavly/testing/store/channel-set-contract.fake';
import type { DetectionRule } from '../conversation-format/format-upgrade.types.js';

/** Test-only: the file the test steps rewrite, one JSON line each. */
export const notesFile = (): string => 'notes.jsonl';

/** Test-only: the channel the second test step adds. */
export const addedChannel = (): string => 'main';

/**
 * Test-only: what places a conversation with no version file in the tests: one with a notes file
 * is of version 0, the lowest it can be (after a crash it may be further along, and the steps are
 * run again, which is safe because each is idempotent).
 */
export const notesRules = (): readonly DetectionRule[] => [
  { version: 0, matches: ({ names }) => names.has(notesFile()) },
];

/** The form of a line before the first step, after it, and after the third. */
const plain = z.object({ text: z.string() });
const versioned = z.object({ text: z.string(), v: z.literal(1) });
const done = z.object({ text: z.string(), v: z.literal(1), done: z.literal(true) });

/** Test-only: the lines of the notes file as `schema` reads them, all of them or a refusal. */
async function notesOf<TSchema extends z.ZodType>(params: {
  files: ConversationFiles;
  schema: TSchema;
}): Promise<z.infer<TSchema>[]> {
  const lines: z.infer<TSchema>[] = [];

  for await (const line of params.files.readJsonLines(notesFile())) {
    lines.push(params.schema.parse(line));
  }

  return lines;
}

/** Test-only: whether every line of the notes file is of the form `schema` says. */
async function allNotesAre(params: {
  files: ConversationFiles;
  schema: z.ZodType;
}): Promise<boolean> {
  for await (const line of params.files.readJsonLines(notesFile())) {
    if (!params.schema.safeParse(line).success) return false;
  }

  return true;
}

/** Test-only: `lines` made again one at a time; `midWrite` runs after the first is given. */
async function* madeAgain(params: {
  lines: readonly object[];
  extra: object;
  midWrite?: (() => Promise<void> | void) | undefined;
}): AsyncGenerator {
  const { lines, extra, midWrite } = params;

  for (const [index, line] of lines.entries()) {
    yield { ...line, ...extra };

    if (index === 0) await midWrite?.();
  }
}

/**
 * Test-only: a chain of three steps for the runner's tests, never shipped. 0 to 1 rewrites the
 * notes file (`{ text }` to `{ text, v: 1 }`: the whole file replaced, so it is cut short half way
 * when `midWrite` never settles); 1 to 2 adds the channel `addedChannel()` (a no-op when it is
 * there); 2 to 3 rewrites the notes again from the form the first step made, so it fails when the
 * steps run out of order. Every step is idempotent and checks its own result.
 */
export function testSteps(
  params: { midWrite?: () => Promise<void> | void } = {},
): readonly FormatStep[] {
  return [
    {
      name: 'notes-versioned',
      from: 0,
      to: 1,
      run: async ({ files }) => {
        const lines = (await notesOf({ files, schema: plain })).map(({ text }) => ({ text }));

        await files.replaceJsonLines({
          name: notesFile(),
          values: madeAgain({ lines, extra: { v: 1 }, midWrite: params.midWrite }),
        });
      },
      verify: (files) => allNotesAre({ files, schema: versioned }),
    },
    {
      name: 'channel-added',
      from: 1,
      to: 2,
      run: async ({ files, context }) => {
        const channel = addedChannel();
        const { created } = await files.addChannel(
          newChannel({ channel, entries: logOf({ channel, count: 2 }) }),
        );

        context.progress({ done: created ? 1 : 0 });
      },
      verify: async (files) => (await files.channels()).includes(addedChannel()),
    },
    {
      name: 'notes-done',
      from: 2,
      to: 3,
      run: async ({ files }) => {
        const lines = await notesOf({ files, schema: versioned });

        await files.replaceJsonLines({
          name: notesFile(),
          values: madeAgain({ lines, extra: { done: true } }),
        });
      },
      verify: (files) => allNotesAre({ files, schema: done }),
    },
  ];
}

/** Test-only: the test steps, each noted by name in `ran` when it runs. */
export function countedSteps(): { steps: readonly FormatStep[]; ran: string[] } {
  const ran: string[] = [];
  const steps = testSteps().map((step) => ({
    ...step,
    run: async (params: Parameters<FormatStep['run']>[0]) => {
      ran.push(step.name);
      await step.run(params);
    },
  }));

  return { steps, ran };
}
