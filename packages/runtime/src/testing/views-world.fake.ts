import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelEntry } from '@sheavly/core/store/store.types';
import { viewsChannelEntrySchema } from '@sheavly/protocol/views/views-channel.validator';
import { MemoryConversationStore } from '@sheavly/testing/store/memory-store.fake';
import { ConversationOrder } from '../nodes/conversation-order.service.js';
import type { ResumedChannel } from '../nodes/stored-channel.types.js';
import type { ViewPutRequest, ViewsLimits, ViewsStored } from '../views/views.types.js';
import { ViewsRegistry } from '../views/views-registry.service.js';
import { manualSchedule } from './manual-schedule.fake.js';
import { readChannel } from './stored-channels.fake.js';
import { conversationId } from './stored-conversation.fake.js';

/**
 * Test-only: a views registry on a memory store and a clock the test drives, as `createHarness`
 * makes one for a conversation. `failures` hears what the registry reports.
 */
export function viewsWorld(
  params: {
    store?: MemoryConversationStore;
    resumed?: ResumedChannel<ViewsStored> | undefined;
    order?: ConversationOrder;
    limits?: Partial<ViewsLimits>;
  } = {},
) {
  const store = params.store ?? new MemoryConversationStore();
  const clock = manualSchedule();
  const failures: StoreError[] = [];
  const registry = ViewsRegistry.attach({
    storage: {
      order: params.order ?? new ConversationOrder(),
      log: (channel) => store.channel({ id: conversationId, channel }),
      onFailure: (failure) => failures.push(failure),
      resumedViews: params.resumed,
    },
    schedule: clock.schedule,
    ...(params.limits && { limits: params.limits }),
  });

  return { store, clock, registry, failures };
}

/** Test-only: the same conversation reopened by another process, on the store the first left. */
export async function reopenedViewsWorld(
  store: MemoryConversationStore,
  limits?: Partial<ViewsLimits>,
) {
  const resumed = await ViewsRegistry.readStored({ store, id: conversationId });
  const order = await ConversationOrder.readStored({ store, id: conversationId });

  return viewsWorld({ store, resumed, order, ...(limits && { limits }) });
}

/** Test-only: every entry of the views channel, once the writes told so far have landed. */
export async function viewEntriesOf(
  world: Pick<ReturnType<typeof viewsWorld>, 'store' | 'registry'>,
): Promise<ChannelEntry[]> {
  await world.registry.flush();

  return readChannel({ store: world.store, id: conversationId, channel: 'views' });
}

/** Test-only: the entries of the views channel, parsed: what a client of the channel reads. */
export async function parsedViewEntriesOf(
  world: Pick<ReturnType<typeof viewsWorld>, 'store' | 'registry'>,
) {
  return (await viewEntriesOf(world)).map((entry) => viewsChannelEntrySchema.parse(entry));
}

/** Test-only: a request to put the extension `build`'s view `main`, with `root` unless overridden. */
export function putRequest(overrides: Partial<ViewPutRequest> = {}): ViewPutRequest {
  return {
    owner: { by: 'extension', extension: 'build' },
    key: 'main',
    surface: 'transcript',
    root: {
      type: 'stack',
      id: 'root',
      children: [
        { type: 'text', id: 'status', content: 'starting' },
        // Long enough that a few progress patches are smaller than the view they change.
        { type: 'text', id: 'detail', content: 'a long line of detail, '.repeat(30) },
        { type: 'progress', id: 'bar', state: 'running', value: 0 },
      ],
    },
    ...overrides,
  };
}

/** Test-only: the operations that set the progress bar of `putRequest`'s view to `value`. */
export function progressOps(value: number) {
  return [
    { op: 'replace', id: 'bar', with: { type: 'progress', id: 'bar', state: 'running', value } },
  ];
}
