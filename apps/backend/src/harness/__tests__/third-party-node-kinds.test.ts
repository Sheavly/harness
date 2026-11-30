/**
 * Acceptance test: a third party declares a node kind and an entry type of its own through
 * `createBackendHarness({ extensions })`. The extension imports only package subpaths and the host
 * checks what it contributes against its manifest, as it does for events.
 */
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Contributions } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { useBackendRuns } from '../../testing/backend-run.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';

const open = useBackendRuns();
const shape = z.object({ done: z.number() });
const FULL: Contributions = {
  nodeKinds: [{ kind: 'notes.sync', version: 1, schema: shape }],
  entries: [{ type: 'notes.row', version: 1, schema: shape }],
};

/** A `notes` extension that declares `workKinds` and `emits.entries` and contributes `contributes`. */
function notes(params: { workKinds: string[]; entries: string[]; contributes?: Contributions }) {
  return defineExtension({
    manifest: manifestOf({
      name: 'notes',
      workKinds: params.workKinds,
      emits: { entries: params.entries },
    }),
    activate: () => params.contributes ?? FULL,
  });
}

describe('a third party contributes a node kind and an entry type', () => {
  it('opens the run when what it contributes is declared in its manifest', async () => {
    const extension = notes({ workKinds: ['notes.sync'], entries: ['notes.row'] });

    await expect(open({ extensions: [extension] })).resolves.toBeDefined();
  });

  it('opens the run for a kind a wildcard in workKinds covers', async () => {
    const extension = notes({ workKinds: ['notes.*'], entries: ['notes.row'] });

    await expect(open({ extensions: [extension] })).resolves.toBeDefined();
  });

  it('refuses a node kind its manifest does not declare in workKinds', async () => {
    const extension = notes({ workKinds: [], entries: ['notes.row'] });

    await expect(open({ extensions: [extension] })).rejects.toThrow(
      /Extension notes uses node kind "notes\.sync".*workKinds/,
    );
  });

  it('refuses an entry type its manifest does not list in emits.entries', async () => {
    const extension = notes({ workKinds: ['notes.sync'], entries: [] });

    await expect(open({ extensions: [extension] })).rejects.toThrow(
      /Extension notes uses entry type "notes\.row".*emits\.entries/,
    );
  });

  it('refuses a kind contributed twice by one extension', async () => {
    const [kind] = FULL.nodeKinds ?? [];
    const extension = notes({
      workKinds: ['notes.sync'],
      entries: [],
      contributes: { nodeKinds: kind ? [kind, kind] : [] },
    });

    await expect(open({ extensions: [extension] })).rejects.toThrow(
      /node kind "notes\.sync" is contributed by both notes and notes/,
    );
  });
});
