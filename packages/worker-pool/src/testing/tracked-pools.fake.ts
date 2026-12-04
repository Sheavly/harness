import { afterEach } from 'vitest';
import type { WorkerPool } from '../worker-pool/worker-pool.service.js';

/**
 * Call it at the top of a test file: the returned function hands a pool back and closes it when the
 * test ends, so a test that fails halfway leaves no worker behind.
 */
export function useTrackedPools(): <Pool extends WorkerPool>(pool: Pool) => Pool {
  const pools: WorkerPool[] = [];

  afterEach(async () => {
    await Promise.all(pools.splice(0).map((pool) => pool.close()));
  });

  return (pool) => {
    pools.push(pool);

    return pool;
  };
}
