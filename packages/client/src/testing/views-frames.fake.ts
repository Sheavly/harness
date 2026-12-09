import type { SubscribeFrame } from '@sheavly/protocol/subscription/subscription.types';
import { subscribeFrameSchema } from '@sheavly/protocol/subscription/subscription.validator';

/**
 * Test-only: the frames of the views channel, each parsed with the contract's schema, so a test
 * cannot send what the real server could not. The views are the extension `build`'s, by key.
 */

const frame = (raw: unknown): SubscribeFrame => subscribeFrameSchema.parse(raw);

const OWNER = { by: 'extension', extension: 'build' };

const stamp = (n: number) => ({ channel: 'views', cursor: `s${String(n)}`, at: n });

/** A view's root: a stack with one text, `content`. */
const viewRoot = (content: string) => ({
  type: 'stack',
  id: 'root',
  children: [{ type: 'text', id: 'title', content }],
});

/** A view as a snapshot holds it: key `key`, revision `rev`, the title `content`. */
export const viewRecord = (params: { key: string; rev: number; content: string }) => ({
  owner: OWNER,
  key: params.key,
  surface: 'transcript',
  rev: params.rev,
  root: viewRoot(params.content),
  placedAt: 1,
});

/** The views as they stand after the views channel's entry `n`. */
export const viewsSnapshot = (params: { n: number; views: object[] }) =>
  frame({ ...stamp(params.n), type: 'snapshot', views: params.views });

/** The views channel's opening: entry 0. */
export const viewsOpened = frame({
  ...stamp(0),
  type: 'opened',
  catalogue: { major: 1, minor: 0 },
});

/** Entry `n`: the view `key` put whole, at revision `rev`. */
export const viewPutFrame = (params: { n: number; key: string; rev: number; content: string }) =>
  frame({
    ...stamp(params.n),
    type: 'view_put',
    order: params.n,
    owner: OWNER,
    key: params.key,
    surface: 'transcript',
    rev: params.rev,
    root: viewRoot(params.content),
  });

/**
 * Entry `n`: the view `key` patched to revision `rev`, its title now `content`, or by `ops` when
 * given (the title's text is then left out).
 */
export const viewPatchFrame = (params: {
  n: number;
  key: string;
  rev: number;
  content?: string;
  ops?: object[];
}) =>
  frame({
    ...stamp(params.n),
    type: 'view_patch',
    owner: OWNER,
    key: params.key,
    rev: params.rev,
    ops: params.ops ?? [
      {
        op: 'replace',
        id: 'title',
        with: { type: 'text', id: 'title', content: params.content ?? '' },
      },
    ],
  });

/** Entry `n`: the view `key` left the channel. */
export const viewRemovedFrame = (params: { n: number; key: string }) =>
  frame({
    ...stamp(params.n),
    type: 'view_removed',
    owner: OWNER,
    key: params.key,
    reason: 'removed',
  });
