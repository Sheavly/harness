import { isInNamespace } from '@sheavly/protocol/extension/extension.utils';
import type { LiveEntry, OpenParams } from './live.types.js';

/**
 * `<extension>.<name>` with a name: the namespace rule of the host (`isInNamespace`, which stays the
 * authority) and something after the dot, so `notes.` alone is nobody's entry type.
 */
function isOwnEntryType(params: { extension: string; name: string }): boolean {
  return isInNamespace(params) && params.name.length > params.extension.length + 1;
}

function isEntry(value: unknown): value is LiveEntry {
  const entry = value as Partial<LiveEntry> | null;

  return typeof entry?.type === 'string' && typeof entry.text === 'string';
}

/**
 * An extension's entries as the bytes of lines, one entry a line, so they take the same way to the
 * ring as a command's output. An entry that is not an entry, or of a type the view does not own,
 * is skipped: the port is untrusted and the host's own check is not the only one.
 */
async function* entriesAsLines(params: {
  entries: AsyncIterable<LiveEntry>;
  extension: string;
  types: readonly string[] | undefined;
}): AsyncGenerator<Uint8Array> {
  const { entries, extension, types } = params;
  const encoder = new TextEncoder();

  for await (const entry of entries) {
    if (!isEntry(entry)) continue;

    if (!isOwnEntryType({ extension, name: entry.type })) continue;

    if (types && !types.includes(entry.type)) continue;

    yield encoder.encode(`${entry.text}\n`);
  }
}

function openNodeEntries(params: OpenParams): AsyncIterable<Uint8Array> | undefined {
  const { source, owner, port, signal } = params;

  if (source.kind !== 'node-entries' || owner.by !== 'extension') return undefined;

  const { extension } = owner;
  const { types } = source;

  // A view may ask for its own entry types only: asking for another extension's is refused.
  if (types?.some((type) => !isOwnEntryType({ extension, name: type }))) return undefined;

  const entries = port.nodeEntries({ node: source.node, ...(types && { types }), signal });

  return entriesAsLines({ entries, extension, types });
}

/**
 * Opens a source on the port as bytes the ring reads, or `undefined` when it cannot be followed
 * (a kind this runtime has no handler for, or entries the view does not own). There is one case
 * for each kind of `LiveSource`: the conformance guard fails a kind that has none.
 */
export function openSource(params: OpenParams): AsyncIterable<Uint8Array> | undefined {
  const { source, port, signal } = params;

  switch (source.kind) {
    case 'node-output':
      return port.nodeOutput({ node: source.node, signal });
    case 'node-entries':
      return openNodeEntries(params);
    default:
      return undefined;
  }
}
