import { extensionEntryBodySchema } from '@sheavly/protocol/channel/channel.validator';
import { extensionEventSchema } from '@sheavly/protocol/event/event.validator';
import { extensionEnvelopeShape } from '@sheavly/protocol/extension/extension.validator';
import { nodeIdSchema } from '@sheavly/protocol/node/node.validator';
import { extensionNoticeSchema } from '@sheavly/protocol/notice/notice.validator';
import { z } from 'zod';
import { ExtensionEmitError } from '../errors/emit.errors.js';
import { assertDeclared, declaredNoticeTopics } from '../host/declaration.utils.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import type { EmitFailure, Emitter, ExtensionEmitSink, RecordedEmit } from './emit.types.js';

/** The contributions an emitter may emit, as they were when the host checked them. */
type Armed = {
  events: ReadonlyMap<string, RecordedEmit>;
  notices: ReadonlyMap<string, RecordedEmit>;
  entries: ReadonlyMap<string, RecordedEmit>;
};

/** Where the capability is in its life: it starts idle, is armed once, and is disarmed for good. */
type State = { kind: 'idle' } | { kind: 'armed'; armed: Armed } | { kind: 'disarmed' };

/** Who emits what, for the refusals: the extension and the kind or topic. */
type Subject = { extension: string; emitted: string };

/** The path and code of each schema issue, never its message or input, which can echo the data. */
function describeIssues(issues: readonly z.core.$ZodIssue[]): string {
  return issues.map((issue) => `${issue.path.join('.') || '(root)'} (${issue.code})`).join(', ');
}

/** Throws the `ExtensionEmitError` for `failure`. */
function refuse(
  params: Subject & { failure: EmitFailure; problem: string; cause?: unknown },
): never {
  throw new ExtensionEmitError(params);
}

/**
 * `data` as the extension's own schema parsed it, as a plain copy (a JSON round trip, which reads
 * every value once): a permissive schema such as `z.any()` returns the caller's own object, and a
 * getter on it could answer differently each time it is read, so what the envelope checks next
 * must be this copy and never that object. Throws an `ExtensionEmitError` when it fails (the
 * message holds issue paths and codes, never values) or when the schema or the data throws (a
 * cycle, deep nesting, a throwing getter): what was thrown is never printed.
 */
function parsedData(params: Subject & { registered: RecordedEmit; data: unknown }): unknown {
  const { registered, data, ...subject } = params;
  let parsed: z.ZodSafeParseResult<unknown>;
  let copy: unknown;

  try {
    parsed = registered.schema.safeParse(data);

    if (parsed.success) {
      const json: string | undefined = JSON.stringify(parsed.data);

      copy = json === undefined ? undefined : JSON.parse(json);
    }
  } catch (caughtError) {
    return refuse({
      ...subject,
      failure: 'invalid-data',
      problem: 'data could not be checked: its schema or the data threw',
      cause: caughtError,
    });
  }

  if (!parsed.success) {
    return refuse({
      ...subject,
      failure: 'invalid-data',
      problem: `data does not match its schema at ${describeIssues(parsed.error.issues)}`,
    });
  }

  return copy;
}

/**
 * The finished `envelope` as the protocol's own `schema` reads it, so what reaches the sink is
 * what the stream and history will accept: the name and namespace, the version, the text and
 * data caps. Throws an `ExtensionEmitError` (`invalid-envelope`, with issue paths and codes only;
 * `invalid-data` when the check itself threw on hostile data).
 */
function checkedEnvelope<TSchema extends z.ZodType>(
  params: Subject & { schema: TSchema; envelope: unknown },
): z.output<TSchema> {
  const { schema, envelope, ...subject } = params;
  let parsed: z.ZodSafeParseResult<z.output<TSchema>>;

  try {
    parsed = schema.safeParse(envelope);
  } catch (caughtError) {
    return refuse({
      ...subject,
      failure: 'invalid-data',
      problem: 'the envelope could not be checked: its data or text threw',
      cause: caughtError,
    });
  }

  if (!parsed.success) {
    return refuse({
      ...subject,
      failure: 'invalid-envelope',
      problem: `the envelope is invalid at ${describeIssues(parsed.error.issues)}`,
    });
  }

  return parsed.data;
}

/**
 * The recorded contribution for an event kind. A kind the manifest does not declare throws an
 * `ExtensionUndeclaredError`; a declared one the extension never contributed, an
 * `ExtensionEmitError`.
 */
function registeredEvent(params: {
  manifest: ExtensionManifest;
  armed: Armed;
  kind: string;
}): RecordedEmit {
  const { manifest, armed, kind } = params;
  const registered = armed.events.get(kind);

  if (registered !== undefined) return registered;

  assertDeclared({
    extension: manifest.name,
    use: 'event',
    name: kind,
    allowed: manifest.emits.events,
    declareIn: 'emits.events',
  });

  return refuse({
    extension: manifest.name,
    emitted: kind,
    failure: 'not-contributed',
    problem: 'activate did not return it in its events, with the schema of its data',
  });
}

/** Like `registeredEvent`, for a notice topic (declared by `emits.modelFacingNotices`). */
function registeredNotice(params: {
  manifest: ExtensionManifest;
  armed: Armed;
  topic: string;
}): RecordedEmit {
  const { manifest, armed, topic } = params;
  const registered = armed.notices.get(topic);

  if (registered !== undefined) return registered;

  assertDeclared({
    extension: manifest.name,
    use: 'notice',
    name: topic,
    allowed: declaredNoticeTopics(manifest),
    declareIn: 'emits.modelFacingNotices (set it to true)',
  });

  return refuse({
    extension: manifest.name,
    emitted: topic,
    failure: 'not-contributed',
    problem: 'activate did not return it in its notices, with the schema of its data',
  });
}

/**
 * Like `registeredEvent`, for an entry type (declared by `emits.entries`). `opened` and `closed`
 * are never in that list (the host writes them), so they are refused as undeclared.
 */
function registeredEntry(params: {
  manifest: ExtensionManifest;
  armed: Armed;
  type: string;
}): RecordedEmit {
  const { manifest, armed, type } = params;
  const registered = armed.entries.get(type);

  if (registered !== undefined) return registered;

  assertDeclared({
    extension: manifest.name,
    use: 'entry type',
    name: type,
    allowed: manifest.emits.entries,
    declareIn: 'emits.entries',
  });

  return refuse({
    extension: manifest.name,
    emitted: type,
    failure: 'not-contributed',
    problem: 'activate did not return it in its entries, with the schema of its data',
  });
}

/** What an extension sets on its node beyond the common fields: the protocol's `data` and `text`. */
const nodeBodySchema = z.object({
  data: extensionEnvelopeShape.data.exactOptional(),
  text: extensionEnvelopeShape.text.exactOptional(),
});

/**
 * The `data` and `text` an extension sets on one of its nodes, each only when given: `data` parsed
 * by the schema recorded for the node's `kind`, and both held to the protocol's caps. Throws an
 * `ExtensionEmitError` naming issue paths and codes, never the values, as an emit does.
 */
export function checkedNodeBody(
  params: Subject & { recorded: RecordedEmit; data: unknown; text: unknown },
): z.output<typeof nodeBodySchema> {
  const { recorded, data, text, ...subject } = params;

  return checkedEnvelope({
    ...subject,
    schema: nodeBodySchema,
    envelope: {
      ...(data !== undefined && { data: parsedData({ ...subject, registered: recorded, data }) }),
      ...(text !== undefined && { text }),
    },
  });
}

/** The node and entry an `entry` emit is, before the sink: the protocol's entry and a node id. */
const entryEmissionSchema = extensionEntryBodySchema.extend({ node: nodeIdSchema });

/**
 * The emit capability of `manifest`'s extension. Nothing can be emitted until `arm` is called
 * (the host does it after `activate` returned and its contributions passed the manifest check),
 * then only what the extension contributed, and nothing again once `disarm` is called. The
 * envelope's `extension` and `version` are the host's: the caller supplies neither. The finished
 * envelope is parsed with the protocol's own schema before the sink sees it. Without a `sink`,
 * an emit throws.
 */
export function createEmitter(params: {
  manifest: ExtensionManifest;
  sink: ExtensionEmitSink | undefined;
}): Emitter {
  const { manifest, sink } = params;
  const extension = manifest.name;
  let state: State = { kind: 'idle' };

  /** The armed contributions and the sink, or the refusal that says which is missing. */
  function ready(emitted: string): { armed: Armed; sink: ExtensionEmitSink } {
    if (state.kind === 'idle') {
      return refuse({
        extension,
        emitted,
        failure: 'not-activated',
        problem: 'it is not activated yet: emit from a tool, hook or task, after activate returned',
      });
    }

    if (state.kind === 'disarmed') {
      return refuse({
        extension,
        emitted,
        failure: 'deactivated',
        problem: 'the host stopped this extension, so it can no longer emit',
      });
    }

    if (sink === undefined) {
      return refuse({
        extension,
        emitted,
        failure: 'no-sink',
        problem: 'the host was given no emit sink, so nothing can carry it',
      });
    }

    return { armed: state.armed, sink };
  }

  return {
    emit: {
      event: ({ kind, data, text, session }) => {
        const target = ready(kind);
        const registered = registeredEvent({ manifest, armed: target.armed, kind });
        const subject = { extension, emitted: kind };
        const event = checkedEnvelope({
          ...subject,
          schema: extensionEventSchema,
          envelope: {
            type: 'extension_event',
            extension,
            kind,
            version: registered.version,
            data: parsedData({ ...subject, registered, data }),
            text,
          },
        });

        target.sink({ kind: 'event', session: session?.id, event });
      },
      notice: ({ topic, data, text, session }) => {
        const target = ready(topic);
        const registered = registeredNotice({ manifest, armed: target.armed, topic });
        const subject = { extension, emitted: topic };
        const notice = checkedEnvelope({
          ...subject,
          schema: extensionNoticeSchema,
          envelope: {
            kind: 'extension-notice',
            extension,
            topic,
            version: registered.version,
            data: parsedData({ ...subject, registered, data }),
            text,
          },
        });

        target.sink({ kind: 'notice', session: session?.id, notice });
      },
      // Each field of the caller's object is read once, here: what is checked is what is sent.
      entry: ({ node, type, data, text }) => {
        const target = ready(type);
        const registered = registeredEntry({ manifest, armed: target.armed, type });
        const subject = { extension, emitted: type };
        const { node: checkedNode, ...entry } = checkedEnvelope({
          ...subject,
          schema: entryEmissionSchema,
          envelope: {
            node,
            type,
            version: registered.version,
            data: parsedData({ ...subject, registered, data }),
            text,
          },
        });

        target.sink({ kind: 'entry', extension, node: checkedNode, entry });
      },
    },
    arm: ({ events, notices, entries }) => {
      if (state.kind === 'disarmed') return;

      state = {
        kind: 'armed',
        armed: {
          events: new Map(events.map((recorded) => [recorded.name, recorded])),
          notices: new Map(notices.map((recorded) => [recorded.name, recorded])),
          entries: new Map(entries.map((recorded) => [recorded.name, recorded])),
        },
      };
    },
    disarm: () => {
      state = { kind: 'disarmed' };
    },
  };
}
