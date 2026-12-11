import { describe, expect, it } from 'vitest';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import { boundLogsOf } from '../bound-logs.utils.js';

const source = (node: string) => ({ kind: 'node-output', node: nodeIdSchema.parse(node) }) as const;
const bound = (node: string): ViewComponent => ({ type: 'log', source: source(node) });
const inline: ViewComponent = { type: 'log', lines: [] };

describe('boundLogsOf', () => {
  it('finds the root when it is a bound log', () => {
    expect(boundLogsOf(bound('c1')).map((log) => log.source.node)).toEqual(['c1']);
  });

  it('finds bound logs in a stack, a section and a list, in order, and skips inline logs', () => {
    const root: ViewComponent = {
      type: 'stack',
      children: [
        bound('c1'),
        inline,
        {
          type: 'section',
          title: 'S',
          children: [bound('c2'), { type: 'list', items: [bound('c3')] }],
        },
        bound('c4'),
      ],
    };

    expect(boundLogsOf(root).map((log) => log.source.node)).toEqual(['c1', 'c2', 'c3', 'c4']);
  });

  it('finds nothing in a view with no bound log', () => {
    expect(boundLogsOf({ type: 'stack', children: [inline, { type: 'divider' }] })).toEqual([]);
  });

  it('walks a very deep tree without overflowing the stack', () => {
    let root: ViewComponent = bound('c1');

    for (let depth = 0; depth < 50_000; depth += 1) root = { type: 'stack', children: [root] };

    expect(boundLogsOf(root)).toHaveLength(1);
  });
});
