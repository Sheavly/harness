import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ExtensionEmitError } from '../../errors/emit.errors.js';
import { ExtensionContributionChangedError } from '../../errors/extension.errors.js';
import type { Contributions, WorkKindContribution } from '../../extension/extension.types.js';
import { fakeExtension } from '../../testing/extension.fake.js';
import {
  FAKE_SCOPE,
  fakeScopeFactory,
  fakeScopeReader,
} from '../../testing/service-factory.fake.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const shape = z.object({});
const sync = { kind: 'one.sync', version: 1, schema: shape };
const syncWork: WorkKindContribution = {
  name: 'one.sync',
  description: 'Syncs',
  completion: 'finite',
};

/** Activates `one` with `contributes`; `startable` is what its consumer says it may start, now and after. */
async function activateOne(contributes: Contributions) {
  const factory = fakeScopeFactory();
  const during: unknown[] = [];
  const host = new ExtensionHost({
    extensions: [
      fakeScopeReader({
        contributes,
        activate: ({ services }) => {
          services.get(FAKE_SCOPE);
          during.push(factory.built[0]?.contributedNodeKinds());

          return contributes;
        },
      }),
    ],
    services: [factory.service],
  });
  const result = await host.activate({ signal });
  const startable = () => factory.built[0]?.contributedNodeKinds();

  return { result, startable, during, host };
}

describe('ServiceConsumer.contributedNodeKinds', () => {
  it('is empty while activate runs, then holds each node kind that is also a work kind, with its completion', async () => {
    const { startable, during } = await activateOne({
      nodeKinds: [sync, { ...sync, kind: 'one.daemon' }],
      workKinds: [syncWork, { ...syncWork, name: 'one.daemon', completion: 'service' }],
    });

    expect(during).toEqual([[]]);
    // Each also carries what the host recorded of the node kind: its version, schema and cursor.
    expect(startable()).toEqual([
      { name: 'one.sync', completion: 'finite', version: 1, schema: shape, cursor: 'sequence' },
      { name: 'one.daemon', completion: 'service', version: 1, schema: shape, cursor: 'sequence' },
    ]);
  });

  it('does not hold a node kind with no work kind of its name, nor a work kind with no node kind', async () => {
    const { startable, result } = await activateOne({
      nodeKinds: [sync],
      workKinds: [{ ...syncWork, name: 'one.other' }],
    });

    expect(result.failed).toEqual([]);
    expect(startable()).toEqual([]);
  });

  it('is empty again once the extension is stopped', async () => {
    const { startable, host } = await activateOne({ nodeKinds: [sync], workKinds: [syncWork] });

    expect(startable()).toHaveLength(1);

    await host.deactivate();

    expect(startable()).toEqual([]);
  });

  it('fails an extension whose work kind has a completion that is neither finite nor service', async () => {
    const odd = Object.assign({ ...syncWork }, { completion: 'forever' });
    const { result } = await activateOne({ workKinds: [odd] });

    expect(result.failed[0]?.cause).toBeInstanceOf(ExtensionEmitError);
    expect(result.failed[0]?.message).toMatch(/its completion must be "finite" or "service"/);
  });

  it('fails an extension whose completion changed after the check, so the record is never stale', async () => {
    const held = { ...syncWork };
    const owner = fakeExtension({
      name: 'one',
      workKinds: ['one.sync'],
      activate: () => ({ nodeKinds: [sync], workKinds: [held] }),
    });
    const flipsCompletion = fakeExtension({
      name: 'late',
      activate: () => {
        held.completion = 'service';

        return {};
      },
    });
    const host = new ExtensionHost({ extensions: [owner, flipsCompletion] });
    const { failed, contributions } = await host.activate({ signal });

    expect(failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
    expect(failed[0]?.message).toMatch(/the completion of "one\.sync" changed/);
    expect(contributions.nodeKinds).toEqual([]);
  });
});
