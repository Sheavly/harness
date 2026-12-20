import { parsedViewEntriesOf, viewsWorld } from '@sheavly/runtime/testing/views-world.fake';
import { VIEW_COALESCE_MS } from '@sheavly/runtime/views/views.constants';
import type { ViewsLimits } from '@sheavly/runtime/views/views.types';
import { ExtensionUiError } from '../errors/ui.errors.js';
import type { Contributions } from '../extension/extension.types.js';
import { ExtensionHost } from '../host/extension-host.service.js';
import type { ExtensionPresenceOption, ExtensionUi } from '../ui/ui.types.js';
import type { FakeExtensionFields, UiWorldExtension } from './extension-fake.types.js';
import { fakeAction, fakeExtension } from './extension.fake.js';

const signal = new AbortController().signal;

/** The `ExtensionUiError` `call` throws; fails the test when it throws nothing or another error. */
export function refusalOf(call: () => unknown): ExtensionUiError {
  try {
    call();
  } catch (caughtError) {
    if (caughtError instanceof ExtensionUiError) return caughtError;

    throw caughtError;
  }

  throw new Error('expected an ExtensionUiError, but the call did not throw');
}

/**
 * Test-only: extensions activated by a real `ExtensionHost` over a real views registry on a memory
 * store and a clock the test drives, with each extension's `context.ui` kept for the test to call.
 * `entries()` are the entries the channel holds, parsed with the protocol's schema: what a reader
 * of the channel sees. Throws when an extension fails to activate, so a test never reads an unarmed
 * `ui`. Without `sink: false` the registry is wired; with it the host has no views sink.
 */
export async function uiWorld(params: {
  extensions: readonly UiWorldExtension[];
  sink?: boolean;
  /** Smaller limits for the registry, to reach a budget without writing for ever. */
  limits?: Partial<ViewsLimits>;
  /** Where the host reads which UIs are attached, and where a listener's failure goes; none by default. */
  presence?: ExtensionPresenceOption;
}) {
  const world = viewsWorld(params.limits ? { limits: params.limits } : {});
  const captured = new Map<string, ExtensionUi>();
  const owned = new Map(params.extensions.map(({ name, nodes = [] }) => [name, nodes]));
  const host = new ExtensionHost({
    extensions: params.extensions.map(({ name, ui, actions = [], deactivate }) => {
      const contributes: Contributions = {
        actions: actions.map((action) => fakeAction({ name: action })),
      };

      return fakeExtension({
        name,
        // The manifest schema checks the names when the extension is defined, so a wrong one fails there.
        ...(ui && { ui: ui as NonNullable<FakeExtensionFields['ui']> }),
        actions,
        activate: (context) => {
          captured.set(name, context.ui);

          return contributes;
        },
        ...(deactivate && { deactivate }),
      });
    }),
    presence: params.presence,
    ...(params.sink !== false && {
      views: {
        registry: world.registry,
        ownsNode: ({ extension, node }) => owned.get(extension)?.includes(String(node)) ?? false,
      },
    }),
  });
  const result = await host.activate({ signal });

  if (result.failed.length > 0) throw new Error('an extension of the ui world failed to activate');

  return {
    ...world,
    host,
    /** The `context.ui` of the extension `name`, which must be in the world. */
    ui(name: string): ExtensionUi {
      const found = captured.get(name);

      if (!found) throw new Error(`no extension ${name} in the ui world`);

      return found;
    },
    entries: () => {
      // What a view is owed is written when its window ends: let it end, on the test's clock.
      world.clock.advance(VIEW_COALESCE_MS);

      return parsedViewEntriesOf(world);
    },
  };
}
