import { ExtensionUiError } from '../errors/ui.errors.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import { callListenerSafely } from './listener-call.utils.js';
import { MAX_PRESENCE_LISTENERS } from './ui.constants.js';
import type {
  ExtensionPresence,
  ExtensionPresenceOption,
  Presence,
  PresenceCapability,
} from './ui.types.js';

/** Where the capability is in its life: it starts idle, is armed once, and is disarmed for good. */
type State = 'idle' | 'armed' | 'disarmed';

/** The presence of a conversation nobody is attached to: no subscriber and nothing they draw. */
function emptyPresence(): Presence {
  return { subscribers: 0, surfaces: new Set(), components: new Set(), sources: new Set() };
}

/**
 * A copy of `presence` with sets of its own, so nothing done to it reaches the one it was made
 * from: what a source hands an extension, and what the host's registry hands its listeners.
 */
export function copiedPresence(presence: Presence): Presence {
  return {
    subscribers: presence.subscribers,
    surfaces: new Set(presence.surfaces),
    components: new Set(presence.components),
    sources: new Set(presence.sources),
  };
}

/** Whether the manifest's `ui` section declares anything: the one thing that lets an extension show or ask. */
function declaresUi(manifest: ExtensionManifest): boolean {
  const { views, surfaces, streams, proposed } = manifest.ui;

  return [views, surfaces, streams, proposed].some((declared) => declared.length > 0);
}

/**
 * The `presence` and `onPresence` of one extension's `context.ui`, held to its manifest like
 * `createUi`: they work once `arm` is called and until `disarm`, and an extension that declared
 * nothing under `ui` is refused as `undeclared`. This is the only module that reads the host's
 * `presence` option (the source and where to report a listener's failure); nothing that writes a
 * view does. Without it (a host that tells nothing) `presence` is empty and no listener is ever
 * called. A listener hears a copy of each change while the extension is armed, never fails the
 * change that told it (its error goes to the reporter, nothing is rethrown), and `disarm` takes
 * all of them off the source for good. At most `MAX_PRESENCE_LISTENERS` are held at once.
 */
function createUiPresence(params: {
  manifest: ExtensionManifest;
  options: { presence?: ExtensionPresenceOption | undefined };
}): PresenceCapability {
  const { manifest, options } = params;
  const extension = manifest.name;
  const source = options.presence?.source;
  const report = options.presence?.report;
  let state: State = 'idle';
  const stops = new Set<() => void>();

  /** Refuses a call that may not read presence: before arming, after stopping, or undeclared. */
  function ready(): void {
    if (state === 'idle') throw new ExtensionUiError({ extension, failure: 'not-activated' });

    if (state === 'disarmed') throw new ExtensionUiError({ extension, failure: 'deactivated' });

    if (!declaresUi(manifest)) throw new ExtensionUiError({ extension, failure: 'undeclared' });
  }

  return {
    api: {
      presence: () => {
        ready();

        return source ? copiedPresence(source.snapshot()) : emptyPresence();
      },
      onPresence: (listener) => {
        ready();

        if (typeof listener !== 'function') throw new TypeError('onPresence takes a function');

        if (!source || !report) return () => undefined;

        if (stops.size >= MAX_PRESENCE_LISTENERS) {
          throw new ExtensionUiError({ extension, failure: 'budget-exceeded' });
        }

        const stopSource = source.subscribe((presence) => {
          if (state !== 'armed') return;

          callListenerSafely({ listener, value: copiedPresence(presence), report });
        });
        const stop = () => {
          stops.delete(stop);
          stopSource();
        };

        stops.add(stop);

        return stop;
      },
    },
    arm: () => {
      if (state === 'idle') state = 'armed';
    },
    disarm: () => {
      state = 'disarmed';

      for (const stop of [...stops]) stop();
    },
  };
}

/**
 * The presence half of every extension's `context.ui` and the switches around its life, by
 * extension name: what `ExtensionCapabilities` composes beside what writes views without naming
 * a member of presence itself, so the composition can be held to the lint rule that keeps view
 * writing from reading presence. `create` answers only the functions `context.ui` gets.
 */
export function createExtensionPresences(options: {
  presence?: ExtensionPresenceOption | undefined;
}) {
  const byExtension = new Map<string, PresenceCapability>();

  return {
    create: (manifest: ExtensionManifest): ExtensionPresence => {
      const capability = createUiPresence({ manifest, options });

      byExtension.set(manifest.name, capability);

      return capability.api;
    },
    arm: (extension: string) => byExtension.get(extension)?.arm(),
    disarm: (extension: string) => byExtension.get(extension)?.disarm(),
    disarmAll: () => byExtension.forEach((capability) => capability.disarm()),
  };
}
