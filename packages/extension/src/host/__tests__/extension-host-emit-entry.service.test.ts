import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { MAX_EXTENSION_DATA_BYTES } from '@sheavly/protocol/extension/extension.constants';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { ExtensionEmitError } from '../../errors/emit.errors.js';
import { ExtensionUndeclaredError } from '../../errors/manifest.errors.js';
import { fakeExtension } from '../../testing/extension.fake.js';
import type { ExtensionEmission, ExtensionEmit } from '../../emit/emit.types.js';
import type { Contributions } from '../../extension/extension.types.js';
import type { FakeExtensionFields } from '../../testing/extension-fake.types.js';
import { ExtensionHost } from '../extension-host.service.js';

const signal = new AbortController().signal;
const shape = z.object({ done: z.number() });
const node = nodeIdSchema.parse('node-1');
const contributes: Contributions = {
  nodeKinds: [{ kind: 'notes.sync', version: 1, schema: shape }],
  workKinds: [{ name: 'notes.sync', description: 'Syncs', completion: 'finite' }],
  entries: [{ type: 'notes.progress', version: 4, schema: shape }],
};
const entry = { node, type: 'notes.progress', data: { done: 1 }, text: 'one done' };

/** A host with `notes`, which keeps `context.emit`; `sent` is what the sink received. */
async function runNotes(params: { fields?: Partial<FakeExtensionFields> } = {}) {
  const { fields = {} } = params;
  const sent: ExtensionEmission[] = [];
  const kept: { emit?: ExtensionEmit } = {};
  const extension = fakeExtension({
    name: 'notes',
    contributes,
    ...fields,
    activate: (context) => {
      kept.emit = context.emit;

      return fields.activate?.(context) ?? fields.contributes ?? contributes;
    },
  });
  const host = new ExtensionHost({
    extensions: [extension],
    emit: (emission) => {
      sent.push(emission);
    },
  });
  const result = await host.activate({ signal });
  const { emit } = kept;

  if (!emit) throw new Error('the extension never activated');

  return { host, result, sent, emit };
}

/** `runNotes` with an entry type whose schema is `z.any()`: it returns the caller's own object. */
const runAnyData = () =>
  runNotes({
    fields: {
      contributes: { entries: [{ type: 'notes.progress', version: 1, schema: z.any() }] },
    },
  });

/** The `ExtensionEmitError` `run` throws, or undefined when it throws none. */
function emitErrorOf(run: () => void): ExtensionEmitError | undefined {
  try {
    run();
  } catch (caughtError) {
    if (caughtError instanceof ExtensionEmitError) return caughtError;

    throw caughtError;
  }

  return undefined;
}

describe('emit.entry', () => {
  it('sends the entry to the sink with the extension’s name and the contributed version', async () => {
    const { emit, sent } = await runNotes();

    emit.entry(entry);

    expect(sent).toEqual([
      {
        kind: 'entry',
        extension: 'notes',
        node,
        entry: { type: 'notes.progress', version: 4, data: { done: 1 }, text: 'one done' },
      },
    ]);
  });

  it('refuses a type the extension declared but did not contribute', async () => {
    const { emit, sent } = await runNotes({ fields: { emits: { entries: ['notes.other'] } } });

    expect(emitErrorOf(() => emit.entry({ ...entry, type: 'notes.other' }))?.failure).toBe(
      'not-contributed',
    );
    expect(sent).toEqual([]);
  });

  // `opened` and `closed` are the host's; the rest are other extensions' and built-in names.
  it.each(['opened', 'closed', 'updated', 'event', 'other.progress', 'agent.opened', 'notes.*'])(
    'refuses the type %s, which the extension never declared',
    async (type) => {
      const { emit, sent } = await runNotes();

      expect(() => emit.entry({ ...entry, type })).toThrow(ExtensionUndeclaredError);
      expect(sent).toEqual([]);
    },
  );

  it.each(['opened', 'closed'])(
    'fails the activation of an extension that contributes the entry type %s',
    async (type) => {
      const { result } = await runNotes({
        fields: {
          contributes: {},
          activate: () => ({ entries: [{ type, version: 1, schema: shape }] }),
        },
      });

      expect(result.failed).toHaveLength(1);
      expect(result.active).toEqual([]);
    },
  );

  it('refuses a node that is not a node id, without printing it', async () => {
    const { emit, sent } = await runNotes();
    const hostile = {
      toString: () => {
        throw new Error('no');
      },
    };

    for (const bad of ['Not A Node', '', 42, 10n, null, hostile, Symbol('x')]) {
      // Called untyped: a caller in plain JavaScript is not held to the node id type.
      const refused = emitErrorOf(() => {
        Reflect.apply(emit.entry, undefined, [{ ...entry, node: bad }]);
      });

      expect(refused?.failure).toBe('invalid-envelope');
      expect(refused?.message).toContain('node');
      expect(refused?.message).not.toContain('Not A Node');
    }

    expect(sent).toEqual([]);
  });

  it('refuses data that fails its schema, naming the path and never the value', async () => {
    const { emit, sent } = await runNotes();
    const secret = 'sk-very-secret-value';
    const refused = emitErrorOf(() => emit.entry({ ...entry, data: { done: secret } }));

    expect(refused?.failure).toBe('invalid-data');
    expect(refused?.message).toContain('done');
    expect(refused?.message).not.toContain(secret);
    expect(sent).toEqual([]);
  });

  it('refuses data over the byte cap, and text that is empty or too long', async () => {
    const big = z.object({ blob: z.string() });
    const { emit } = await runNotes({
      fields: {
        contributes: { entries: [{ type: 'notes.progress', version: 1, schema: big }] },
      },
    });
    const call = (extra: object) => () =>
      emit.entry({ ...entry, data: { blob: 'x' }, text: 'ok', ...extra });

    expect(call({ data: { blob: 'x'.repeat(MAX_EXTENSION_DATA_BYTES) } })).toThrow(
      /invalid at data/,
    );
    expect(call({ text: '' })).toThrow(/text \(too_small\)/);
    expect(call({ text: 'x'.repeat(2001) })).toThrow(/text \(too_big\)/);
    expect(call({})).not.toThrow();
  });

  it('sends a text with control characters as given: a front end escapes it, as for an event', async () => {
    const { emit, sent } = await runNotes();

    emit.entry({ ...entry, text: 'line\nline \u001b[31m' });

    expect(sent[0]).toMatchObject({ entry: { text: 'line\nline \u001b[31m' } });
  });

  it('refuses hostile data with a typed error that prints none of it', async () => {
    const { emit, sent } = await runAnyData();
    const cycle: { self?: unknown } = {};

    cycle.self = cycle;

    const hostile = [
      cycle,
      { amount: 10n },
      {
        get leaked(): string {
          throw new Error('sk-getter-secret');
        },
      },
    ];

    for (const data of hostile) {
      const refused = emitErrorOf(() => emit.entry({ ...entry, data }));

      expect(refused).toBeInstanceOf(ExtensionEmitError);
      expect(refused?.message).not.toContain('sk-getter-secret');
    }

    expect(sent).toEqual([]);
  });

  it('sends a plain copy of the data its schema accepted, read once, even when the schema is z.any()', async () => {
    const { emit, sent } = await runAnyData();
    let reads = 0;
    const data = {
      get done() {
        reads++;

        return reads === 1 ? 1 : 'changed on the second read';
      },
    };

    emit.entry({ ...entry, data });

    expect(reads).toBe(1);
    expect(sent[0]).toMatchObject({ entry: { data: { done: 1 } } });
    expect(sent[0]).not.toMatchObject({ entry: { data } });
  });

  it('refuses a getter that is fine for the schema and then fails the envelope’s own check, from the copy only', async () => {
    const { emit, sent } = await runAnyData();
    let reads = 0;
    const data = {
      get blob(): string {
        reads++;

        return reads === 1 ? 'x'.repeat(MAX_EXTENSION_DATA_BYTES) : 'small';
      },
    };

    expect(emitErrorOf(() => emit.entry({ ...entry, data }))?.failure).toBe('invalid-envelope');
    expect(sent).toEqual([]);
  });

  it('sends what a toJSON of the data answered, once, as the plain copy it checked', async () => {
    const { emit, sent } = await runAnyData();
    let calls = 0;

    emit.entry({
      ...entry,
      data: {
        toJSON: () => {
          calls++;

          return calls === 1 ? 'first' : 'second';
        },
      },
    });

    expect(calls).toBe(1);
    expect(sent[0]).toMatchObject({ entry: { data: 'first' } });
  });

  it('cannot even be defined with an entry type of another extension’s namespace, so its emitter never holds one', () => {
    expect(() =>
      fakeExtension({
        name: 'notes',
        emits: { entries: ['other.progress'] },
        contributes: { entries: [{ type: 'other.progress', version: 1, schema: shape }] },
      }),
    ).toThrow(/must start with "notes\."/);
  });

  it('reads each field of the call once, so a getter that changes its answer decides nothing', async () => {
    const { emit, sent } = await runNotes();
    const reads: string[] = [];
    const call = {
      get node() {
        reads.push('node');

        return reads.length > 1 ? nodeIdSchema.parse('other-node') : node;
      },
      get type() {
        reads.push('type');

        return 'notes.progress';
      },
      get data() {
        reads.push('data');

        return { done: 1 };
      },
      get text() {
        reads.push('text');

        return 'one done';
      },
    };

    emit.entry(call);

    expect(reads).toEqual(['node', 'type', 'data', 'text']);
    expect(sent[0]).toMatchObject({ node });
  });

  it('throws before activate returned, and after the host stopped the extension', async () => {
    let early: unknown;
    const { host, emit, sent } = await runNotes({
      fields: {
        activate: (context) => {
          try {
            context.emit.entry(entry);
          } catch (caughtError) {
            early = caughtError;
          }

          return contributes;
        },
      },
    });

    expect(early).toMatchObject({ failure: 'not-activated' });

    await host.deactivate();

    expect(emitErrorOf(() => emit.entry(entry))?.failure).toBe('deactivated');
    expect(sent).toEqual([]);
  });
});
