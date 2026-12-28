import type { NodeUsage, UsageView } from '@sheavly/protocol/usage/usage.types';
import { nodeUsageSchema } from '@sheavly/protocol/usage/usage-channel.validator';
import { usageFiguresSchema } from '@sheavly/protocol/usage/usage.validator';

const figures = (more: object = {}) =>
  usageFiguresSchema.parse({
    calls: 12,
    inputTokens: 84_210,
    outputTokens: 5_902,
    cacheReadTokens: 60_000,
    cacheWriteTokens: 2_000,
    estimatedCostUsd: 0.4213,
    missingUsageCalls: 0,
    unpricedCalls: 0,
    incomplete: false,
    ...more,
  });

/** What one node used, with its context window when it is known, parsed with the wire schema. */
export const nodeUsage = (raw: object): NodeUsage =>
  nodeUsageSchema.parse({ ...figures(), node: 'main', ...raw });

/** The usage a client holds: the conversation's total and the main agent's record with its window. */
export const storedUsage = (): UsageView => ({
  total: figures(),
  nodes: [nodeUsage({ node: 'main', context: { used: 64_000, cached: 60_000, window: 200_000 } })],
});

/** The same total with calls that reported no usage, had no price, or are missing. */
export const gappedUsage = (): UsageView => ({
  total: figures({ missingUsageCalls: 2, unpricedCalls: 1, incomplete: true }),
  nodes: [],
});
