import { isInNamespace } from '@sheavly/protocol/extension/extension.utils';
import type { ViewOwner } from '@sheavly/protocol/views/views.types';
import type { PortFrame, SourcePort } from '../live/live.types.js';
import type { FramesSource } from './frames.types.js';

/**
 * Whether a view of `owner` may follow `stream` through `port`: the port has frames, the owner is
 * an extension and the stream is in that extension's own namespace (`<extension>.<name>`, with a
 * name). The host refuses an undeclared stream at write time; this is the second line, so a view
 * can never follow another extension's frames, and a harness view follows none.
 */
export function canFollowStream(params: {
  port: SourcePort | undefined;
  stream: string;
  owner: ViewOwner;
}): boolean {
  const { port, stream, owner } = params;

  if (port?.frames === undefined || owner.by !== 'extension') return false;

  // `notes.` alone is nobody's stream: something must follow the dot.
  return (
    isInNamespace({ extension: owner.extension, name: stream }) &&
    stream.length > owner.extension.length + 1
  );
}

/**
 * The key a following is held under: the owner's extension and the stream, joined by a character
 * neither can hold, so what one owner follows is never what another reaches. An owner that is not
 * an extension follows nothing (`canFollowStream`), so it has a key of its own that no following
 * is ever stored under.
 */
export function followKeyOf(params: { stream: string; owner: ViewOwner }): string {
  const { stream, owner } = params;

  return owner.by === 'extension' ? `${owner.extension}\u0000${stream}` : `\u0000${stream}`;
}

/**
 * The handler of the `frames` kind of source: opens the stream on the port, for one stream at a
 * time, or `undefined` when it cannot be followed (see `canFollowStream`). The caller reads what
 * it delivers as untrusted. There is one handler for each kind of `SourceRef`: the guard test
 * fails a kind that has none.
 */
export function openFrames(params: {
  source: FramesSource;
  owner: ViewOwner;
  port: SourcePort;
  signal: AbortSignal;
}): Promise<AsyncIterable<PortFrame>> | undefined {
  const { source, owner, port, signal } = params;

  if (!canFollowStream({ port, stream: source.stream, owner })) return undefined;

  return port.frames?.({ streams: [source.stream], signal });
}
