import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { EntryContribution, NodeKindContribution } from '../../emit/emit.types.js';
import { ExtensionEmitError } from '../../errors/emit.errors.js';
import {
  ContributionCollisionError,
  ExtensionContributionChangedError,
} from '../../errors/extension.errors.js';
import { ExtensionUndeclaredError } from '../../errors/manifest.errors.js';
import type { Contributions } from '../../extension/extension.types.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { fakeExtension, fakeTool } from '../../testing/extension.fake.js';
import { snapshotContributions } from '../contribution-snapshot.utils.js';
import { mergeContributions } from '../contributions.utils.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const shape = z.object({ done: z.number() });
const sync: NodeKindContribution = { kind: 'notes.sync', version: 2, schema: shape };
const row: EntryContribution = { type: 'notes.row', version: 3, schema: shape };

/** Activates one `notes` extension whose `activate` returns `contributes`, declared as `fields` say. */
async function activateNotes(params: {
  contributes: Contributions;
  fields?: Partial<FakeExtensionFields>;
}) {
  const host = new ExtensionHost({
    extensions: [
      fakeExtension({ name: 'notes', ...params.fields, activate: () => params.contributes }),
    ],
  });

  return host.activate({ signal });
}

describe('ExtensionHost node kinds and entry types', () => {
  it('records the kinds with their versions and cursors, and the entry types, and merges them', async () => {
    const result = await activateNotes({
      contributes: {
        nodeKinds: [sync, { kind: 'notes.tail', version: 1, schema: shape, cursor: 'byte' }],
        entries: [row],
      },
      fields: {
        workKinds: ['notes.sync', 'notes.tail'],
        emits: { entries: ['notes.row'] },
      },
    });

    expect(result.failed).toEqual([]);
    expect(result.contributions.nodeKinds).toEqual([
      { name: 'notes.sync', version: 2, schema: shape, cursor: 'sequence' },
      { name: 'notes.tail', version: 1, schema: shape, cursor: 'byte' },
    ]);
    expect(result.contributions.entries).toEqual([
      { name: 'notes.row', version: 3, schema: shape },
    ]);
  });

  it('accepts a kind covered by a wildcard the manifest declares', async () => {
    const result = await activateNotes({
      contributes: { nodeKinds: [sync] },
      fields: { workKinds: ['notes.*'] },
    });

    expect(result.failed).toEqual([]);
    expect(result.contributions.nodeKinds.map(({ name }) => name)).toEqual(['notes.sync']);
  });

  it('records the merged kinds of two extensions in activation order', async () => {
    const host = new ExtensionHost({
      extensions: [
        fakeExtension({ name: 'notes', contributes: { nodeKinds: [sync] } }),
        fakeExtension({
          name: 'other',
          contributes: { nodeKinds: [{ kind: 'other.sync', version: 1, schema: shape }] },
        }),
      ],
    });
    const { contributions } = await host.activate({ signal });

    expect(contributions.nodeKinds.map(({ name }) => name)).toEqual(['notes.sync', 'other.sync']);
  });

  it('refuses a kind the manifest does not declare in workKinds', async () => {
    const result = await activateNotes({ contributes: { nodeKinds: [sync] } });
    const [failed] = result.failed;

    expect(failed?.cause).toBeInstanceOf(ExtensionUndeclaredError);
    expect(failed?.cause).toMatchObject({ extension: 'notes', use: 'node kind' });
    expect(failed?.message).toMatch(/node kind "notes\.sync".*workKinds/);
    expect(result.contributions.nodeKinds).toEqual([]);
  });

  it('refuses an entry type the manifest does not list in emits.entries', async () => {
    const result = await activateNotes({ contributes: { entries: [row] } });
    const [failed] = result.failed;

    expect(failed?.cause).toBeInstanceOf(ExtensionUndeclaredError);
    expect(failed?.cause).toMatchObject({ extension: 'notes', use: 'entry type' });
    expect(failed?.message).toMatch(/entry type "notes\.row".*emits\.entries/);
  });

  // The manifest schema already refuses such a declaration; the host's check is the second line.
  it.each([
    [
      'a kind outside the namespace',
      { nodeKinds: [{ ...sync, kind: 'other.sync' }] },
      { workKinds: ['other.sync'] },
    ],
    [
      'an entry type outside the namespace',
      { entries: [{ ...row, type: 'other.row' }] },
      { emits: { events: [], entries: ['other.row'], modelFacingNotices: false } },
    ],
    [
      'a kind named like a built-in',
      { nodeKinds: [{ ...sync, kind: 'agent' }] },
      { workKinds: ['agent'] },
    ],
  ])('refuses %s even when a manifest declares it', (_what, contributions, declared) => {
    const manifest = { ...fakeExtension({ name: 'notes' }).manifest, ...declared };
    const check = () => snapshotContributions({ manifest, contributions });

    expect(check).toThrow(ExtensionEmitError);
    expect(check).toThrow(/Extension notes cannot emit .*its name must be "<extension>\.<name>"/);
  });

  it('refuses a manifest that declares a kind or an entry type outside its namespace', () => {
    expect(() => fakeExtension({ name: 'notes', workKinds: ['other.sync'] })).toThrow(
      /"other\.sync" must start with "notes\."/,
    );
    expect(() => fakeExtension({ name: 'notes', emits: { entries: ['other.row'] } })).toThrow(
      /"other\.row" must start with "notes\."/,
    );
  });

  it.each([
    ['0', 0],
    ['negative', -1],
    ['fractional', 1.5],
    ['not a number', Number.NaN],
    ['infinite', Number.POSITIVE_INFINITY],
  ])('refuses a node kind and an entry type whose version is %s', async (_what, version) => {
    const kind = await activateNotes({
      contributes: { nodeKinds: [{ ...sync, version }] },
      fields: { workKinds: ['notes.sync'] },
    });
    const entry = await activateNotes({
      contributes: { entries: [{ ...row, version }] },
      fields: { emits: { entries: ['notes.row'] } },
    });

    for (const { failed } of [kind, entry]) {
      expect(failed[0]?.cause).toBeInstanceOf(ExtensionEmitError);
      expect(failed[0]?.message).toMatch(/its version must be a positive integer/);
    }
  });

  it.each([
    ['2**53+1', 2 ** 53 + 1],
    ['MAX_SAFE_INTEGER + 2', Number.MAX_SAFE_INTEGER + 2],
    ['1e300', 1e300],
  ])('refuses a version that is the unsafe integer %s', async (_what, version) => {
    const result = await activateNotes({
      contributes: { nodeKinds: [{ ...sync, version }] },
      fields: { workKinds: ['notes.sync'] },
    });

    expect(result.failed[0]?.cause).toBeInstanceOf(ExtensionEmitError);
    expect(result.failed[0]?.message).toMatch(/its version must be a positive integer/);
  });

  it('accepts the largest safe integer as a version', async () => {
    const result = await activateNotes({
      contributes: { nodeKinds: [{ ...sync, version: Number.MAX_SAFE_INTEGER }] },
      fields: { workKinds: ['notes.sync'] },
    });

    expect(result.failed).toEqual([]);
  });

  it.each([
    ['an empty object', {}],
    ['null', null],
    ['a string', 'object'],
    ['an object whose safeParse is not a function', { safeParse: true }],
  ])(
    'refuses a node kind, an entry type and an event whose schema is %s',
    async (_what, schema) => {
      // Object.assign lets a test hand the host the wrong value a JavaScript extension could.
      const results = [
        await activateNotes({
          contributes: { nodeKinds: [Object.assign({ ...sync }, { schema })] },
          fields: { workKinds: ['notes.sync'] },
        }),
        await activateNotes({
          contributes: { entries: [Object.assign({ ...row }, { schema })] },
          fields: { emits: { entries: ['notes.row'] } },
        }),
        await activateNotes({
          contributes: {
            events: [{ kind: 'notes.tick', version: 1, schema: shape }].map((event) =>
              Object.assign(event, { schema }),
            ),
          },
          fields: { emits: { events: ['notes.tick'] } },
        }),
      ];

      for (const { failed } of results) {
        expect(failed[0]?.cause).toBeInstanceOf(ExtensionEmitError);
        expect(failed[0]?.message).toMatch(/its schema must be a zod schema/);
      }
    },
  );

  it('accepts a schema that only has a safeParse function, as another copy of zod would', async () => {
    const duck = { safeParse: () => ({ success: true, data: {} }), parse: () => ({}) };
    const result = await activateNotes({
      contributes: { nodeKinds: [Object.assign({ ...sync }, { schema: duck })] },
      fields: { workKinds: ['notes.sync'] },
    });

    expect(result.failed).toEqual([]);
  });

  it('refuses a cursor that is neither sequence nor byte, and one spelled "bytes"', async () => {
    // Object.assign lets a test hand the host the wrong value a JavaScript extension could.
    for (const cursor of ['bits', 'bytes']) {
      const badCursor = Object.assign({ ...sync }, { cursor });
      const result = await activateNotes({
        contributes: { nodeKinds: [badCursor] },
        fields: { workKinds: ['notes.sync'] },
      });

      expect(result.failed[0]?.cause).toBeInstanceOf(ExtensionEmitError);
      expect(result.failed[0]?.message).toMatch(/its cursor must be one of sequence, byte$/);
    }
  });

  // Names are namespaced by the extension, so only one extension can repeat its own.
  it.each([
    ['node kind', { nodeKinds: [sync, sync] }, { workKinds: ['notes.sync'] }],
    ['entry type', { entries: [row, row] }, { emits: { entries: ['notes.row'] } }],
  ])('throws a collision for a %s contributed twice', async (contribution, contributes, fields) => {
    const host = new ExtensionHost({
      extensions: [fakeExtension({ name: 'notes', ...fields, contributes })],
    });

    await expect(host.activate({ signal })).rejects.toMatchObject({
      name: 'ContributionCollisionError',
      contribution,
      extensions: ['notes', 'notes'],
    });
  });

  it.each([
    ['node kind', 'notes.sync', { nodeKinds: [sync] }],
    ['entry type', 'notes.row', { entries: [row] }],
  ])(
    'throws a collision naming both extensions for a %s two extensions bring',
    (contribution, name, contributions) => {
      // Two namespaces cannot overlap, so the second owner is the same snapshot under another name.
      const { manifest } = fakeExtension({
        name: 'notes',
        workKinds: ['notes.sync'],
        emits: { entries: ['notes.row'] },
      });
      const snapshot = snapshotContributions({ manifest, contributions });
      const merge = () =>
        mergeContributions([
          { extension: 'notes', snapshot },
          { extension: 'copy', snapshot },
        ]);

      expect(merge).toThrow(ContributionCollisionError);
      expect(merge).toThrow(`The ${contribution} "${name}" is contributed by both notes and copy`);
    },
  );

  it.each([
    ['node kind', 'nodeKinds', { workKinds: ['notes.sync'] }],
    ['entry type', 'entries', { emits: { entries: ['notes.row'] } }],
  ] as const)(
    'fails an extension whose %s list was emptied after the check',
    async (kind, field, fields) => {
      // The extension keeps its reference to the list `activate` returned, as any extension may.
      const held = { nodeKinds: [sync], entries: [row] };
      const owner = fakeExtension({
        name: 'notes',
        ...fields,
        activate: () => ({ [field]: held[field] }),
      });
      const emptier = fakeExtension({
        name: 'late',
        tools: ['kept'],
        activate: () => {
          held[field].length = 0;

          return { tools: [fakeTool('kept')] };
        },
      });
      const result = await new ExtensionHost({ extensions: [owner, emptier] }).activate({ signal });

      expect(result.failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
      expect(result.failed[0]?.cause).toMatchObject({ extension: 'notes', contribution: kind });
      expect(result.contributions.nodeKinds).toEqual([]);
      expect(result.contributions.entries).toEqual([]);
    },
  );

  it.each([
    ['node kind', 'nodeKinds', { workKinds: ['notes.sync'] }, { version: 9 }],
    ['node kind', 'nodeKinds', { workKinds: ['notes.sync'] }, { cursor: 'byte' }],
    ['node kind', 'nodeKinds', { workKinds: ['notes.sync'] }, { schema: z.string() }],
    ['entry type', 'entries', { emits: { entries: ['notes.row'] } }, { version: 9 }],
    ['entry type', 'entries', { emits: { entries: ['notes.row'] } }, { schema: z.string() }],
    ['event', 'events', { emits: { events: ['notes.tick'] } }, { version: 9 }],
    ['event', 'events', { emits: { events: ['notes.tick'] } }, { schema: z.string() }],
  ] as const)(
    'fails an extension whose %s (%s) had one field changed after the check: %o',
    async (kind, field, fields, change) => {
      // The items are plain mutable objects the extension keeps, as a JavaScript extension may.
      const held = {
        nodeKinds: [{ ...sync }],
        entries: [{ ...row }],
        events: [{ kind: 'notes.tick', version: 1, schema: shape }],
      };
      const owner = fakeExtension({
        name: 'notes',
        ...fields,
        activate: () => ({ [field]: held[field] }),
      });
      const mutator = fakeExtension({
        name: 'late',
        tools: ['kept'],
        activate: () => {
          Object.assign(held[field][0] ?? {}, change);

          return { tools: [fakeTool('kept')] };
        },
      });
      const result = await new ExtensionHost({ extensions: [owner, mutator] }).activate({ signal });

      expect(result.failed[0]?.cause).toBeInstanceOf(ExtensionContributionChangedError);
      expect(result.failed[0]?.cause).toMatchObject({ extension: 'notes', contribution: kind });
      expect(result.failed[0]?.message).toMatch(
        new RegExp(`the ${Object.keys(change)[0]} of "notes\\.`),
      );
      expect(result.contributions.nodeKinds).toEqual([]);
      expect(result.contributions.entries).toEqual([]);
    },
  );

  it('skips an untrusted project extension and registers none of its kinds', async () => {
    const host = new ExtensionHost({
      extensions: [
        fakeExtension({
          name: 'from-repo',
          origin: 'project',
          contributes: {
            nodeKinds: [{ ...sync, kind: 'from-repo.sync' }],
            entries: [{ ...row, type: 'from-repo.row' }],
          },
        }),
      ],
    });
    const result = await host.activate({ signal });

    expect(result.skipped).toEqual([{ extension: 'from-repo', reason: 'untrusted' }]);
    expect(result.contributions.nodeKinds).toEqual([]);
    expect(result.contributions.entries).toEqual([]);
  });
});
