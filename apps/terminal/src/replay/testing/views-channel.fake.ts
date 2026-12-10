import {
  closedEntry,
  openedEntry,
  patchEntry,
  putEntry,
  removedEntry,
} from '@sheavly/ui-runtime/testing/view-entries.fake';
import { conversationChannels, writeChannelFile, writeConversation } from './conversation.fake.js';

/** Between two entries of the conversation the views take one order each, so each order is made this much wider. */
const ORDER_ROOM = 1_000_000;

/** An entry of the views channel, made for the cursor at `position` (the opening is 0). */
type ViewsStep = (position: number) => Record<string, unknown>;

/** The progress bar of the view `main`: running at `value`, the root of the first put. */
const progressRoot = (value: number) => ({
  type: 'stack',
  id: 'root',
  children: [
    { type: 'text', id: 'status', content: 'compiling' },
    { type: 'progress', id: 'bar', state: 'running', value },
  ],
});

/** The put of view `key` (an extension `owner`'s) at revision `rev`. */
export const putStep =
  (
    params: {
      rev?: number;
      value?: number;
      key?: string;
      owner?: string;
      root?: unknown;
      extra?: object;
    } = {},
  ): ViewsStep =>
  (position) =>
    putEntry({
      root: params.root ?? progressRoot(params.value ?? 0),
      rev: params.rev ?? 1,
      position,
      ...(params.key !== undefined && { key: params.key }),
      ...(params.owner !== undefined && { owner: params.owner }),
      extra: { title: 'Build', ...params.extra },
    });

/** The patch that moves the progress bar to `value`, making revision `rev`. */
export const patchStep =
  (params: { rev: number; value: number; key?: string }): ViewsStep =>
  (position) =>
    patchEntry({
      rev: params.rev,
      position,
      ops: [
        {
          op: 'replace',
          id: 'bar',
          with: { type: 'progress', id: 'bar', state: 'running', value: params.value },
        },
      ],
      ...(params.key !== undefined && { key: params.key }),
    });

/** The removal of view `key`, for `reason`. */
export const removeStep =
  (params: { key?: string; reason?: string } = {}): ViewsStep =>
  (position) =>
    removedEntry({
      position,
      ...(params.key !== undefined && { key: params.key }),
      ...(params.reason !== undefined && { reason: params.reason }),
    });

/** The closing of the channel. */
export const closeStep: ViewsStep = (position) => closedEntry(position);

/** The write order stamp of `entry`: zero for one that has none. */
function orderOf(entry: object): number {
  return 'order' in entry && typeof entry.order === 'number' ? entry.order : 0;
}

/** The text an entry holds somewhere, to find the entry a view is to come after. */
const holds = (params: { entry: object; text: string }) =>
  JSON.stringify(params.entry).includes(params.text);

/**
 * Test-only: `channels` with a views channel added, its entries written right after the entry that
 * holds `afterText` (the first of any channel, in write order) and before whatever came next.
 * Every order of the conversation is made `ORDER_ROOM` times wider to leave the views room between
 * its entries; the views channel starts with its opening, and `steps` follow it, numbered from 1.
 */
export function withViews(params: {
  channels?: Record<string, object[]>;
  afterText?: string;
  steps: readonly ViewsStep[];
}): Record<string, object[]> {
  const { channels = conversationChannels(), afterText = 'Looking.', steps } = params;
  const wide = Object.fromEntries(
    Object.entries(channels).map(([name, entries]) => [
      name,
      entries.map((entry) => ({ ...entry, order: orderOf(entry) * ORDER_ROOM })),
    ]),
  );
  const anchor = Object.values(wide)
    .flat()
    .filter((entry) => holds({ entry, text: afterText }))
    .toSorted((a, b) => orderOf(a) - orderOf(b))[0];

  if (anchor === undefined) throw new Error(`no entry holds ${afterText}`);

  const views = [openedEntry(), ...steps.map((step, index) => step(index + 1))].map(
    (entry, index) => ({ ...entry, order: orderOf(anchor) + index + 1 }),
  );

  return { ...wide, views };
}

/** Test-only: a progress view put at 20 % and moved to 100 % by three patches, as an extension reports a build. */
export const buildSteps: readonly ViewsStep[] = [
  putStep({ value: 0.2 }),
  patchStep({ rev: 2, value: 0.5 }),
  patchStep({ rev: 3, value: 0.8 }),
  patchStep({ rev: 4, value: 1 }),
];

/** The lines a replay writes for a view itself: its header, a step's label and the update note. */
const OWN_VIEW_LINE = [
  /^⬡ \w+ — /,
  /^— s\d+ (put|patch) \(rev \d+\)$/,
  /^— s\d+ removed \(.*\) · ⬡ /,
  /^\(updated \d+ times?\)$/,
];

/**
 * Test-only: the lines of `out` that stand at column 0 and open as a replay's own lines do (`▎`,
 * `⏺`, `⬡ `, `— s`, `(updated `) but are none of the lines a replay writes for a view. Only for
 * output of the views channel alone (`--node views`): the rest of a conversation writes such lines.
 */
export function forgedLines(out: string): string[] {
  return out
    .split('\n')
    .filter((line) => /^(▎|⏺|⬡ |— s|\(updated )/.test(line))
    .filter((line) => !OWN_VIEW_LINE.some((own) => own.test(line)));
}

/**
 * Test-only: makes conversation folders (`writeConversation`'s, in a folder `make` creates) that
 * hold the views channel `steps` make after the reply `afterText`.
 */
export function viewsConversationIn(make: (prefix: string) => Promise<string>) {
  return async (steps: readonly ViewsStep[], afterText?: string): Promise<string> => {
    const folder = await make('replay');
    const channels = withViews({ steps, ...(afterText !== undefined && { afterText }) });

    await writeConversation({ folder });

    // The channels are written again with their orders made wide, so the views sit among them.
    for (const [channel, entries] of Object.entries(channels)) {
      await writeChannelFile({ folder, channel, entries });
    }

    return folder;
  };
}
