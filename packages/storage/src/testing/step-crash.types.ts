import type { FormatStep } from '@sheavly/core/store/format.types';
import type { FormatHook } from '../conversation-format/format-upgrade.types.js';
import type { formatWorldOver } from './format-world-over.fake.js';

/** Test-only: what a world of a test of a step gives (`formatWorldOver`). */
export type CrashWorld = ReturnType<typeof formatWorldOver>;

/** Test-only: opens a world over `root`, seeded unless `seed` is false (a process restarting over a crash). */
export type OpenWorld = (params: {
  root: string;
  seed?: boolean;
  hook?: FormatHook;
  steps?: readonly FormatStep[];
}) => Promise<CrashWorld>;
