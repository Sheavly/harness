import type { StoreError } from '@sheavly/core/errors/store.errors';
import type { ChannelLog, ConversationStore } from '@sheavly/core/store/store.types';
import { VIEWS_CHANNEL_NAME } from '@sheavly/protocol/node/node.constants';
import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { MAX_VIEWS_PER_CONVERSATION } from '@sheavly/protocol/views/views.constants';
import type {
  ViewHeader,
  ViewOwner,
  ViewRemovalReason,
  ViewsChannelEntry,
  ViewsSnapshot,
} from '@sheavly/protocol/views/views.types';
import { headerOf, sameOwner } from '@sheavly/protocol/views/views.utils';
import type { ConversationOrder } from '../nodes/conversation-order.service.js';
import type { ConversationChannel, NodeChannelStorage } from '../nodes/nodes.types.js';
import { readStoredChannel } from '../nodes/stored-channel.helper.js';
import { StoredChannel } from '../nodes/stored-channel.service.js';
import type { ResumedChannel } from '../nodes/stored-channel.types.js';
import {
  MAX_OWNER_LIVE_VIEWS,
  MAX_OWNER_VIEW_BYTES,
  MAX_OWNER_VIEW_ENTRIES,
} from './views.constants.js';
import type {
  Schedule,
  ViewPatchRequest,
  ViewPutRequest,
  ViewsEntryBody,
  ViewsLimits,
  ViewsRefusal,
  ViewsResult,
  ViewsStored,
} from './views.types.js';
import { ViewBudgets } from './views-budget.service.js';
import { checkPatch, checkPut } from './views-check.helper.js';
import {
  entryCost,
  openedBody,
  patchBody,
  putBody,
  removedBody,
  stampedEntry,
} from './views-entries.utils.js';
import { LiveView } from './views-live.service.js';
import { viewsChannelRules } from './views-rules.utils.js';
import { systemSchedule } from './views-schedule.helper.js';

const refused = (refusal: ViewsRefusal): ViewsResult => ({ ok: false, refusal });

/** Which view an owner's key names: one string, since neither part holds a `/` or a `:`. */
const idOf = ({ owner, key }: { owner: ViewOwner; key: string }): string =>
  `${owner.by === 'harness' ? 'harness' : `extension:${owner.extension}`}/${key}`;

/**
 * A conversation's views channel: the authoritative state of each view an owner has put, which is
 * what a snapshot says, and the entries that tell a reader how it got there. A change is checked
 * with the protocol's own rules (the schemas and `applyViewEntry`) before anything is written, so
 * a refused change writes nothing and the view keeps its last good state; the refusal carries
 * codes and paths, never a value.
 *
 * Writes are coalesced per view (`LiveView`): at most one entry per `VIEW_COALESCE_MS`, the final
 * state always written, and a caller never waits for a write. The windows and the notifications'
 * lifetimes run on the `schedule` it is given.
 *
 * Budgets are counted on the entries written, per owner: a change that adds an entry to the log
 * is admitted against them first and refused with `budget_exceeded` when it would pass a limit;
 * one that joins what a view is already owed adds none. A removal is never refused. The storing,
 * ordering and snapshot are the stored channel's (`StoredChannel`), as for the usage channel, and
 * a reopened conversation goes on from what it left, views and budgets alike. A reopened
 * notification lives its ttl again from the reopening.
 *
 * It writes no `closed` entry when the conversation closes (`stop`): the views stay, so a reopened
 * conversation shows what it showed. `removeAll` is the removal for views that should go with it.
 */
export class ViewsRegistry
  extends StoredChannel<ViewsChannelEntry, ViewsStored, ViewsSnapshot>
  implements ConversationChannel
{
  readonly #live = new Map<string, LiveView>();
  readonly #budgets: ViewBudgets;
  readonly #limits: ViewsLimits;
  readonly #schedule: Schedule;
  #closing = false;

  constructor(params: {
    log: ChannelLog;
    order: ConversationOrder;
    onFailure?: ((failure: StoreError) => void) | undefined;
    resumed?: ResumedChannel<ViewsStored> | undefined;
    schedule?: Schedule | undefined;
    limits?: Partial<ViewsLimits> | undefined;
  }) {
    const { resumed } = params;

    super({
      ...viewsChannelRules,
      log: params.log,
      order: params.order,
      onFailure: params.onFailure,
      resumed,
    });
    this.#schedule = params.schedule ?? systemSchedule;
    this.#limits = {
      ownerEntries: MAX_OWNER_VIEW_ENTRIES,
      ownerBytes: MAX_OWNER_VIEW_BYTES,
      ownerViews: MAX_OWNER_LIVE_VIEWS,
      ...params.limits,
    };
    this.#budgets = new ViewBudgets({
      limits: this.#limits,
      ...(resumed && 'view' in resumed && { spent: resumed.view.spent }),
    });

    if (resumed && 'view' in resumed) {
      for (const record of resumed.view.views.views) {
        const { root, rev } = record;

        this.#hold({ header: headerOf(record), root, rev }).armExpiry();
      }
    }
  }

  /**
   * The stored views channel of a conversation being reopened, for `NodeChannelStorage.resumedViews`:
   * where it stands, the views its entries build and what each owner has written. Undefined when
   * none is stored, and a failure when it cannot be gone on from (`readStoredChannel`).
   */
  static readStored(params: {
    store: Pick<ConversationStore, 'channel' | 'channels'>;
    id: ConversationId;
  }): Promise<ResumedChannel<ViewsStored> | undefined> {
    return readStoredChannel({ ...params, ...viewsChannelRules });
  }

  /**
   * Starts storing a conversation's views channel. Call it once, right after the registries are
   * made: the channel opens (a reopened one goes on). Without `schedule`, windows and lifetimes
   * run on the system's timers.
   */
  static attach(params: {
    storage: NodeChannelStorage;
    schedule?: Schedule;
    limits?: Partial<ViewsLimits>;
  }): ViewsRegistry {
    const { storage, schedule, limits } = params;
    const registry = new ViewsRegistry({
      log: storage.log(VIEWS_CHANNEL_NAME),
      order: storage.order,
      onFailure: storage.onFailure,
      resumed: storage.resumedViews,
      schedule,
      limits,
    });

    if (!storage.resumedViews) registry.#tellBody(openedBody());

    return registry;
  }

  /**
   * Puts a view: it is new, or it replaces the owner's view of the same key whole. Refused, with
   * nothing written, when it breaks the channel's contract or a bound of a view, when the owner
   * or the conversation holds as many views as it may, or when the owner's budget is spent.
   */
  put(request: ViewPutRequest): ViewsResult {
    if (this.#unavailable()) return refused({ code: 'channel_closed', path: '' });

    const held = this.#live.get(idOf(request));
    const rev = (held?.rev ?? 0) + 1;
    const checked = checkPut({ request, rev });

    if (!checked.ok) return checked;

    const { header, root } = checked.checked;
    const full = held ? undefined : this.#viewLimitHit(header.owner);

    if (full) return refused({ code: full, path: 'key' });

    const expected = this.#admitted({
      view: held,
      owner: header.owner,
      body: putBody({ header, rev, root }),
    });

    if (expected === undefined) return refused({ code: 'budget_exceeded', path: '' });

    const view = held ?? this.#hold({ header, root, rev: 0 });

    view.header = header;
    view.root = root;
    view.owe({ change: { kind: 'put' }, expected });
    view.armExpiry();

    return { ok: true };
  }

  /**
   * Changes a view by component id. The operations are checked on the view as it now is (what is
   * not yet written included), so a patch that would break a bound, name a component that is not
   * there or reuse an id is refused with the view left as it was.
   */
  patch(request: ViewPatchRequest): ViewsResult {
    if (this.#unavailable()) return refused({ code: 'channel_closed', path: '' });

    const view = this.#live.get(idOf(request));

    if (!view) return refused({ code: 'unknown_view', path: 'key' });

    const checked = checkPatch({ request, held: view });

    if (!checked.ok) return checked;

    const { ops, root } = checked.checked;
    const body = patchBody({ header: view.header, rev: view.rev + 1, ops });
    const expected = this.#admitted({ view, owner: view.header.owner, body });

    if (expected === undefined) return refused({ code: 'budget_exceeded', path: '' });

    view.root = root;
    view.owe({ change: { kind: 'patch', ops }, expected });

    return { ok: true };
  }

  /** Removes the owner's view `key`: what is owed it is written first, then its removal. */
  remove(params: { owner: ViewOwner; key: string }): ViewsResult {
    const view = this.#live.get(idOf(params));

    if (!view) return refused({ code: 'unknown_view', path: 'key' });

    this.#removeView({ view, reason: 'removed' });

    return { ok: true };
  }

  /** Removes every view of `owner`, for an owner that stopped. */
  removeOwner(owner: ViewOwner): void {
    const isOwner = sameOwner(owner);

    for (const view of [...this.#live.values()]) {
      if (isOwner(view.header.owner)) this.#removeView({ view, reason: 'owner-stopped' });
    }
  }

  /**
   * Removes every view an extension owns, as `owner-stopped`, and keeps the harness's own. For a
   * conversation just reopened, before its extensions activate: an extension's state went with
   * the process that held it, so its stored views are no one's to change, and one that is still
   * installed puts them again.
   */
  removeExtensionOwned(): void {
    for (const view of [...this.#live.values()]) {
      if (view.header.owner.by === 'extension') {
        this.#removeView({ view, reason: 'owner-stopped' });
      }
    }
  }

  /** Removes every view, for a conversation whose views should not outlive it. */
  removeAll(): void {
    for (const view of [...this.#live.values()]) {
      this.#removeView({ view, reason: 'conversation-closed' });
    }
  }

  /**
   * The views as the stored entries leave them, after writing what each is owed: a snapshot shows
   * the last state. A view that was owed something starts its window again, so a snapshot does not
   * let a view write faster than one entry per window. It writes at most one extra entry per view
   * that is owed a change, and none for a view that is owed nothing. The snapshot is a copy the
   * caller may change: the views it holds are the registry's state, which it never shares.
   */
  override async snapshot(): Promise<ViewsSnapshot> {
    for (const view of this.#live.values()) view.tellOwed({ reopenWindow: true });

    return structuredClone(await super.snapshot());
  }

  /** Writes what each view is owed, cancels the windows and lifetimes, and stops: the views stay. */
  override stop(): Promise<void> {
    this.#closing = true;

    for (const view of this.#live.values()) {
      view.cancelTimers();
      view.tellOwed({ reopenWindow: false });
    }

    return super.stop();
  }

  #unavailable(): boolean {
    return this.#closing || !this.writing();
  }

  /** Which limit a new view of `owner` would pass, if any: the owner's or the conversation's. */
  #viewLimitHit(owner: ViewOwner): 'too_many_owner_views' | 'too_many_views' | undefined {
    const isOwner = sameOwner(owner);
    const own = [...this.#live.values()].filter((view) => isOwner(view.header.owner));

    if (own.length >= this.#limits.ownerViews) return 'too_many_owner_views';

    return this.#live.size >= MAX_VIEWS_PER_CONVERSATION ? 'too_many_views' : undefined;
  }

  /**
   * The bytes admitted against the owner's budget for the entry a change adds to the log: none
   * for a change that joins what the view is already owed, which adds no entry. Undefined when the
   * budget refuses it.
   */
  #admitted(params: {
    view: LiveView | undefined;
    owner: ViewOwner;
    body: ViewsEntryBody;
  }): number | undefined {
    const { view, owner, body } = params;

    if (view?.isOwed) return 0;

    const bytes = entryCost(body);

    return this.#budgets.admit({ owner, bytes }) ? bytes : undefined;
  }

  #hold(params: { header: ViewHeader; root: ViewComponent; rev: number }): LiveView {
    const view = new LiveView({
      ...params,
      deps: {
        schedule: this.#schedule,
        tell: (body) => this.#tellBody(body),
        settle: (settled) => this.#budgets.settle(settled),
        expire: (expired) => this.#removeView({ view: expired, reason: 'expired' }),
      },
    });

    this.#live.set(idOf(params.header), view);

    return view;
  }

  #removeView(params: { view: LiveView; reason: ViewRemovalReason }): void {
    const { view, reason } = params;
    const body = removedBody({ header: view.header, reason });

    view.cancelTimers();
    view.tellOwed({ reopenWindow: false });
    this.#budgets.spend({ owner: view.header.owner, bytes: entryCost(body) });
    this.#tellBody(body);
    this.#live.delete(idOf(view.header));
  }

  #tellBody(body: ViewsEntryBody): void {
    this.tell((stamp) => stampedEntry({ stamp, body }));
  }
}
