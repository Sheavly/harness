import type { ExtensionViewsSink } from '@sheavly/extension/ui/ui.types';
import type { Harness } from '@sheavly/host/host/host.types';
import type { NodeChannelStorage } from '@sheavly/runtime/nodes/nodes.types';

/**
 * For a conversation reopened from storage, before its extensions activate: removes every view an
 * extension left in the stored views channel, as `owner-stopped`. An extension's state is gone
 * with the process that held it (a crash, or a conversation reopened without the extension), so
 * those views would otherwise stay for ever and count against the owner's caps; an extension that
 * is still installed puts its views again in `activate`. The harness's own views stay. Does
 * nothing for a new conversation, which has no stored channel, nor without a views channel.
 */
export function removeStoredExtensionViews(params: {
  harness: Pick<Harness, 'viewsChannel'>;
  channels: Pick<NodeChannelStorage, 'resumedViews'> | undefined;
}): void {
  const { harness, channels } = params;

  if (channels?.resumedViews === undefined) return;

  harness.viewsChannel?.removeExtensionOwned();
}

/**
 * What the extension host writes the views of this run's extensions to: the conversation's views
 * registry, and the node registry's own rule for which nodes an extension owns (the one
 * `emit.entry` is held to), so a view cannot bind another extension's node entries. Undefined when
 * the harness keeps no channels, so it has no registry: an extension's `context.ui` then refuses
 * with `no-sink`, as an emit does without a sink. The host stamps each extension's name as the
 * owner and removes its views as `owner-stopped` when it stops; this is the only place the
 * registry is handed to extension code, and what is handed is the four methods the host calls.
 */
export function viewsSinkOf(
  harness: Pick<Harness, 'viewsChannel' | 'sessions'>,
): ExtensionViewsSink | undefined {
  const { viewsChannel, sessions } = harness;

  if (!viewsChannel) return undefined;

  return {
    registry: viewsChannel,
    ownsNode: ({ extension, node }) => sessions.nodes.ownsNode({ extension, id: node }),
  };
}
