import type { ConversationId } from '@sheavly/protocol/server/server.types';
import type { CensusForm } from './census-world.types.js';

const MODEL = '4b1f9a52-3c5e-4a77-9d64-0e2b7f1c8a30';
const PROFILE = '9d2c7e10-6a4b-4f38-b1e5-5c0a8d3f2b99';

/** Test-only: the index of conversation `id` as today's program writes it, or as the one before `effort` (`mode`). */
function indexOf(params: { id: ConversationId; key?: 'effort' | 'mode' }): string {
  const { id, key = 'effort' } = params;

  return JSON.stringify({
    id,
    title: 'Chat',
    modelId: MODEL,
    [key]: 'medium',
    workspace: '/work',
    profile: PROFILE,
    status: 'closed',
    startedAt: 1,
    updatedAt: 2,
  });
}

const line = (value: unknown) => `${JSON.stringify(value)}\n`;
const node = { id: 'tree', title: 'Chat' };
const TREE_OPENED = line({ channel: 'tree', type: 'opened', cursor: 's0', at: 1000, node });
const TREE_UPDATED = line({ channel: 'tree', type: 'updated', cursor: 's1', at: 1500, node });
const MAIN_OPENED = line({
  channel: 'main',
  type: 'opened',
  cursor: 's0',
  at: 1000,
  node: { id: 'main', title: 'Chat' },
});
const STREAM_ENTRY = line({
  seq: 0,
  sessionId: 'session-main',
  at: 1000,
  kind: 'update',
  update: {
    type: 'session_started',
    session: {
      id: 'session-main',
      rootId: 'session-main',
      depth: 1,
      title: 'Main',
      state: 'running',
      startedAt: 1000,
      modelId: '33333333-3333-4333-8333-333333333333',
      effort: 'medium',
    },
  },
});
const USER_LINE = line({ seq: 0, entry: { role: 'user', content: 'a prompt' } });
/** A line that could be a notice and is not a record: a write cut off, with its newline. */
const DAMAGED_NOTICE = '{"seq":1,"entry":{"role":"notice"\n';

type Files = Record<string, string>;

/**
 * Test-only: the files of each form a conversation folder can be in, as a map from name to text. A
 * name with a `/` is inside a folder, `format.json` is the version file. They are what the real
 * steps read: an index of every field, a stream with a real first entry, a tree and a main
 * channel that open as the store writes them.
 */
export const CENSUS_FORM_FILES: Record<CensusForm, (id: ConversationId) => Files> = {
  current: (id) => ({
    'format.json': '{"version":5}',
    'index.json': indexOf({ id }),
    'channels/tree.jsonl': TREE_OPENED + TREE_UPDATED,
    'channels/main.jsonl': MAIN_OPENED,
    'history.jsonl': USER_LINE,
  }),
  'stream-only': (id) => ({
    'index.json': indexOf({ id, key: 'mode' }),
    'stream.jsonl': STREAM_ENTRY,
  }),
  'stream-only-no-index': () => ({ 'stream.jsonl': STREAM_ENTRY }),
  'stream-only-torn': (id) => ({ 'index.json': indexOf({ id }), 'stream.jsonl': '{"seq":0,"sess' }),
  'stream-bad-first-line': (id) => ({ 'index.json': indexOf({ id }), 'stream.jsonl': '{}\n' }),
  'channels-no-tree': (id) => ({
    'index.json': indexOf({ id }),
    'stream.jsonl': STREAM_ENTRY,
    'channels/main.jsonl': MAIN_OPENED,
  }),
  'channels-no-tree-no-index': () => ({
    'stream.jsonl': STREAM_ENTRY,
    'channels/main.jsonl': MAIN_OPENED,
  }),
  'event-form': (id) => ({
    'index.json': indexOf({ id }),
    'stream.jsonl': STREAM_ENTRY,
    'channels/tree.jsonl': TREE_OPENED + TREE_UPDATED,
    'channels/main.jsonl': MAIN_OPENED,
  }),
  'tree-no-stream': (id) => ({
    'index.json': indexOf({ id }),
    'channels/tree.jsonl': TREE_OPENED,
    'history.jsonl': USER_LINE,
  }),
  half: (id) => ({ 'index.json': indexOf({ id }), 'channels/main.jsonl': MAIN_OPENED }),
  'stamped-2-no-tree': (id) => ({
    'format.json': '{"version":2}',
    'index.json': indexOf({ id }),
    'channels/main.jsonl': MAIN_OPENED,
  }),
  'stamped-future': (id) => ({ 'format.json': '{"version":99}', 'index.json': indexOf({ id }) }),
  'bad-version-file': (id) => ({ 'format.json': 'not json', 'index.json': indexOf({ id }) }),
  // The history is a link to a file elsewhere: the world makes the link.
  'linked-history': (id) => ({
    'format.json': '{"version":4}',
    'index.json': indexOf({ id }),
    'channels/tree.jsonl': TREE_OPENED,
  }),
  'damaged-index': () => ({
    'format.json': '{"version":3}',
    'index.json': '{"id":',
    'channels/tree.jsonl': TREE_OPENED,
  }),
  'index-no-shape': (id) => ({
    'format.json': '{"version":3}',
    'index.json': JSON.stringify({ id, title: 1 }),
    'channels/tree.jsonl': TREE_OPENED,
  }),
  'damaged-history': (id) => ({
    'format.json': '{"version":4}',
    'index.json': indexOf({ id }),
    'channels/tree.jsonl': TREE_OPENED,
    'history.jsonl': USER_LINE + DAMAGED_NOTICE,
  }),
  'torn-tree': (id) => ({
    'index.json': indexOf({ id }),
    'stream.jsonl': STREAM_ENTRY,
    'channels/main.jsonl': MAIN_OPENED,
    'channels/tree.jsonl': '{"channel":"tree","type":"op',
  }),
  // The first line is an entry and the last complete line is not.
  'damaged-tree': (id) => ({
    'index.json': indexOf({ id }),
    'stream.jsonl': STREAM_ENTRY,
    'channels/main.jsonl': MAIN_OPENED,
    'channels/tree.jsonl': `${TREE_OPENED}{"not":"an entry"}\n`,
  }),
  empty: () => ({}),
};
