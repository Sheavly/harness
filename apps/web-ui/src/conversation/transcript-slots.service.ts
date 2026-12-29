import type { Item, ItemId } from '@sheavly/protocol/item/item.types';
import type { MessageId } from '@sheavly/protocol/message/message.types';
import {
  presentRunningToolCall,
  presentToolCall,
} from '@sheavly/ui-runtime/presenters/present-tool-call.utils';
import { presentMessage } from '@sheavly/ui-runtime/presenters/present-message.utils';
import type { PresentedView } from '@sheavly/ui-runtime/presenters/presenters.types';
import { MAX_TRANSCRIPT_ITEMS } from './conversation.constants.js';
import type {
  CallNode,
  NoticeKind,
  TranscriptSlot,
  ToolHeader,
  ViewSink,
} from './conversation.types.js';
import { presentNotice, presentPrompt, withNodeState } from './page-views.utils.js';

/** Where a slot sits in the write order, and when it was written. */
type Place = { order: number; at: number };

/** The view a slot is drawn as: a presenter's, whatever the slot holds so far. */
function viewOf(slot: TranscriptSlot): PresentedView {
  const context = slot.node === undefined ? {} : { node: slot.node };

  switch (slot.kind) {
    case 'message':
      return presentMessage(
        slot.item ?? { kind: 'message', id: slot.id, text: slot.text, reason: 'completed' },
      );
    case 'tool':
      return slot.item
        ? presentToolCall({
            item: withNodeState({ item: slot.item, state: slot.nodeState }),
            context,
          })
        : presentRunningToolCall({ started: slot.header, context });
    case 'prompt':
      return presentPrompt({ messageId: slot.messageId, text: slot.text });
    case 'notice':
      return presentNotice({ kind: slot.notice, about: slot.about });
  }
}

/**
 * What a conversation's transcript holds, one slot for each reply, tool call, prompt and notice,
 * and what of it is drawn. A change marks its slot, and `flush` presents only the marked slots, so
 * the cost of a change is that of one view and never of the whole transcript. At most
 * `MAX_TRANSCRIPT_ITEMS` items are drawn, the newest by write order: the runtime holds a bounded
 * number of views, and an older item that is out is counted, not drawn.
 */
export class TranscriptSlots {
  readonly #sink: ViewSink;
  readonly #slots = new Map<string, TranscriptSlot>();
  readonly #marked = new Set<string>();
  /** The slots inside the window, kept until a slot is added or moved; none means all are in. */
  #inside: ReadonlySet<string> | undefined;
  #windowStale = false;

  constructor(sink: ViewSink) {
    this.#sink = sink;
  }

  /** How many items are older than the window and so not drawn. */
  get leftOut(): number {
    return Math.max(0, this.#itemCount() - MAX_TRANSCRIPT_ITEMS);
  }

  /** A reply that has started and has no text yet. */
  startMessage(params: Place & { id: ItemId }): void {
    const { id, order, at } = params;

    this.#add(`message:${id}`, {
      kind: 'message',
      id,
      text: '',
      item: undefined,
      order,
      at,
      viewKey: undefined,
      node: undefined,
      nodeState: undefined,
    });
  }

  /** Text that came after `offset` units of a reply: only what the slot lacks is taken. */
  growMessage(params: { id: ItemId; offset: number; text: string }): void {
    const { id, offset, text } = params;
    const key = `message:${id}`;
    const slot = this.#slots.get(key);

    if (slot?.kind !== 'message' || slot.item || offset > slot.text.length) return;

    const fresh = text.slice(slot.text.length - offset);

    if (fresh === '') return;

    slot.text += fresh;
    this.#marked.add(key);
  }

  /** A tool call that has started, before its item. */
  startTool(params: Place & { header: ToolHeader }): void {
    const { header, order, at } = params;

    this.#add(`tool:${header.id}`, {
      kind: 'tool',
      header,
      item: undefined,
      order,
      at,
      viewKey: undefined,
      node: undefined,
      nodeState: undefined,
    });
  }

  /** A completed item of an agent: a reply or a call replaces what was drawn while it ran. Reasoning is never drawn. */
  completeItem(params: Place & { item: Item }): void {
    const { item, order, at } = params;

    if (item.kind === 'reasoning') return;

    if (item.kind === 'message') {
      const slot = this.#slots.get(`message:${item.id}`);

      if (slot?.kind === 'message') {
        slot.item = item;
        slot.text = item.text;
        this.#marked.add(`message:${item.id}`);

        return;
      }

      this.#add(`message:${item.id}`, {
        kind: 'message',
        id: item.id,
        text: item.text,
        item,
        order,
        at,
        viewKey: undefined,
        node: undefined,
        nodeState: undefined,
      });

      return;
    }

    const slot = this.#slots.get(`tool:${item.id}`);

    if (slot?.kind === 'tool') {
      slot.item = item;
      this.#marked.add(`tool:${item.id}`);

      return;
    }

    this.#add(`tool:${item.id}`, {
      kind: 'tool',
      header: { id: item.id, name: item.name, description: item.description },
      item,
      order,
      at,
      viewKey: undefined,
      node: undefined,
      nodeState: undefined,
    });
  }

  /** What the user sent, which started a run. */
  addPrompt(params: Place & { messageId: MessageId; text: string }): void {
    const { messageId, text, order, at } = params;

    this.#add(`prompt:${messageId}`, {
      kind: 'prompt',
      messageId,
      text,
      order,
      at,
      viewKey: undefined,
      node: undefined,
      nodeState: undefined,
    });
  }

  /** A notice about the conversation, drawn until the user dismisses it. */
  addNotice(params: Place & { notice: NoticeKind; about: string }): void {
    const { notice, about, order, at } = params;

    this.#add(`notice:${notice}:${about}`, {
      kind: 'notice',
      notice,
      about,
      order,
      at,
      viewKey: undefined,
      node: undefined,
      nodeState: undefined,
    });
  }

  /** Takes a notice away by the key of its view; any other view is left alone. */
  dismiss(params: { viewKey: string; at: number }): void {
    for (const [key, slot] of this.#slots) {
      if (slot.kind !== 'notice' || slot.viewKey !== params.viewKey) continue;

      this.#slots.delete(key);
      this.#marked.delete(key);
      this.#sink.withdraw({ key: params.viewKey, at: params.at });
    }
  }

  /** The node each tool call started, from the tree: a call whose node changed is drawn again. */
  bindNodes(nodeByCall: ReadonlyMap<string, CallNode>): void {
    for (const [key, slot] of this.#slots) {
      if (slot.kind !== 'tool') continue;

      const callId = slot.item?.callId ?? slot.header.callId;
      const node = callId === undefined ? undefined : nodeByCall.get(callId);

      if (node?.id === slot.node && node?.state === slot.nodeState) continue;

      slot.node = node?.id;
      slot.nodeState = node?.state;
      this.#marked.add(key);
    }
  }

  /** Presents each marked slot that is inside the window, and takes out what the window has left behind. */
  flush(): void {
    const inside = this.#window();

    for (const key of this.#marked) {
      const slot = this.#slots.get(key);

      if (!slot || (inside && !inside.has(key) && slot.kind !== 'notice')) continue;

      // A reply that has started and holds no text yet is nothing to draw: its first delta marks it again.
      if (slot.kind === 'message' && slot.text === '') continue;

      const view = viewOf(slot);

      slot.viewKey = view.key;
      this.#sink.place({ view, order: slot.order, at: slot.at });
    }

    this.#marked.clear();
    this.#takeOutOutside(inside);
  }

  #add(key: string, slot: TranscriptSlot): void {
    if (this.#slots.has(key)) return;

    this.#slots.set(key, slot);
    this.#marked.add(key);
    this.#windowStale = true;
  }

  #itemCount(): number {
    let count = 0;

    for (const slot of this.#slots.values()) if (slot.kind !== 'notice') count += 1;

    return count;
  }

  /** The keys of the newest items when there are more than fit, else nothing: every slot is in. */
  #window(): ReadonlySet<string> | undefined {
    if (!this.#windowStale) return this.#inside;

    this.#windowStale = false;

    if (this.#itemCount() <= MAX_TRANSCRIPT_ITEMS) {
      this.#inside = undefined;

      return undefined;
    }

    const newest = [...this.#slots.entries()]
      .filter(([, slot]) => slot.kind !== 'notice')
      .sort(([, a], [, b]) => a.order - b.order)
      .slice(-MAX_TRANSCRIPT_ITEMS);

    this.#inside = new Set(newest.map(([key]) => key));

    return this.#inside;
  }

  #takeOutOutside(inside: ReadonlySet<string> | undefined): void {
    if (!inside) return;

    for (const [key, slot] of this.#slots) {
      if (slot.kind === 'notice' || inside.has(key) || slot.viewKey === undefined) continue;

      this.#sink.withdraw({ key: slot.viewKey, at: slot.at });
      slot.viewKey = undefined;
    }
  }
}
