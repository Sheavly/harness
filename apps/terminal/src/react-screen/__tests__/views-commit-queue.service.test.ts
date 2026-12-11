import { describe, expect, it, vi } from 'vitest';
import type { PlacedView } from '../../views/view-placer.types.js';
import { COMMIT_QUEUE_MAX_VIEWS, COMMIT_ROWS_PER_TICK } from '../react-screen.constants.js';
import { ViewsCommitQueue } from '../views-commit-queue.service.js';

/** A placed view that is only a name: the queue draws it through the test's `rowsOf`. */
const placed = (name: string) => ({ view: { key: name }, updates: 0 }) as unknown as PlacedView;

const nameOf = (item: PlacedView) => (item.view as unknown as { key: string }).key;

/** A queue whose blocks are `rows` rows of the view's name each, and what it wrote. */
function queueOf(rows: number) {
  const written: string[] = [];
  const rowsOf = vi.fn((item: PlacedView) => Array.from({ length: rows }, () => nameOf(item)));
  const queue = new ViewsCommitQueue({ rowsOf, write: (text) => written.push(text) });

  return { queue, written, rowsOf };
}

describe('ViewsCommitQueue', () => {
  it('writes each block whole, in the order it was added, with a blank row after it', () => {
    const { queue, written } = queueOf(2);

    queue.add([placed('a'), placed('b')]);
    queue.add([placed('c')]);
    queue.flush();

    expect(written).toEqual(['a\na\n\n', 'b\nb\n\n', 'c\nc\n\n']);
    expect(queue.waiting).toBe(false);
  });

  it('writes nothing when nothing waits', () => {
    const { queue, written } = queueOf(2);

    queue.flush();

    expect(written).toEqual([]);
  });

  it('writes no more rows than a tick is given, and folds the rest into one line that it drops', () => {
    // Each block is five rows and a blank one.
    const { queue, written } = queueOf(5);
    const fits = Math.floor(COMMIT_ROWS_PER_TICK / 6);

    queue.add(Array.from({ length: 100 }, (_unused, at) => placed(`v${String(at)}`)));
    queue.flush();

    const blocks = written.slice(0, -1);
    const rows = blocks.reduce((total, block) => total + block.split('\n').length - 1, 0);

    expect(blocks).toHaveLength(fits);
    expect(rows).toBeLessThanOrEqual(COMMIT_ROWS_PER_TICK);
    expect(blocks.map((block) => block.split('\n')[0])).toEqual(
      Array.from({ length: fits }, (_unused, at) => `v${String(at)}`),
    );
    expect(written.at(-1)).toBe(`… ${String(100 - fits)} views not shown\n\n`);

    // Dropped, not kept for the next tick.
    written.length = 0;
    queue.flush();

    expect(written).toEqual([]);
    expect(queue.waiting).toBe(false);
  });

  it('holds no more views than its size however many are added, and counts the rest', () => {
    const { queue, written, rowsOf } = queueOf(1);
    const total = COMMIT_QUEUE_MAX_VIEWS * 40;

    for (let at = 0; at < total; at += 1) queue.add([placed(`v${String(at)}`)]);

    expect(queue.size).toBe(COMMIT_QUEUE_MAX_VIEWS);

    queue.flush();

    const shown = written.length - 1;

    expect(rowsOf.mock.calls.length).toBeLessThanOrEqual(COMMIT_QUEUE_MAX_VIEWS);
    expect(written.at(-1)).toBe(`… ${String(total - shown)} views not shown\n\n`);
    expect(queue.size).toBe(0);
  });
});

/** A queue of blocks of `rows` rows, with what it wrote and the order it said each view was done in. */
function eventsOf(rows: number) {
  const events: string[] = [];
  const queue = new ViewsCommitQueue({
    rowsOf: (item) => Array.from({ length: rows }, () => nameOf(item)),
    write: (text) => events.push(`write ${text.split('\n')[0] ?? ''}`),
    onDone: (item) => events.push(`done ${nameOf(item)}`),
  });

  return { queue, events };
}

describe('a view that is out of the commit queue', () => {
  it('is done once its block was written, and not before', () => {
    const { queue, events } = eventsOf(2);

    queue.add([placed('a'), placed('b')]);
    expect(events).toEqual([]);

    queue.flush();
    expect(events).toEqual(['write a', 'done a', 'write b', 'done b']);
  });

  it('is done when it did not fit the rows of a tick, and is not written', () => {
    const { queue, events } = eventsOf(COMMIT_ROWS_PER_TICK / 2);

    queue.add([placed('a'), placed('b'), placed('c')]);
    queue.flush();

    expect(events.filter((event) => event.startsWith('done'))).toEqual([
      'done a',
      'done b',
      'done c',
    ]);
    expect(events.filter((event) => event.startsWith('write a'))).toEqual(['write a']);
    expect(events.at(-1)).toBe('write … 2 views not shown');
  });

  it('is done when it did not fit the queue, at once, since it is only counted', () => {
    const { queue, events } = eventsOf(1);

    for (let at = 0; at < COMMIT_QUEUE_MAX_VIEWS; at += 1) queue.add([placed(`v${String(at)}`)]);

    queue.add([placed('over')]);
    expect(events).toEqual(['done over']);
  });
});
