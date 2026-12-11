import type { LiveSource } from '@sheavly/ui-runtime/live/live.types';

/** What `useLive` follows: a bound log's `source`, and how many lines it keeps (`tail`, the runtime's default when absent). */
export type UseLiveParams = { source: LiveSource; tail?: number };
