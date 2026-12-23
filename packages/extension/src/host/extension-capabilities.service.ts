import type { Emitter, ExtensionEmit } from '../emit/emit.types.js';
import { createEmitter } from '../emit/emit.utils.js';
import type { ExtensionLive } from '../live/live.types.js';
import { createExtensionLives } from '../live/live.utils.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import type { ExtensionUi, UiCapability } from '../ui/ui.types.js';
import type { ContributionSnapshot, ExtensionHostOptions } from './extension-host.types.js';
import { createUi } from '../ui/ui.utils.js';
import { createExtensionPresences } from '../ui/ui-presence.utils.js';

/**
 * What the host hands each extension to act on the run through, and keeps the switches of: its
 * `emit` and its `ui` (the views it writes and the presence it reads). All are built idle, armed
 * from what the host checked of the extension's contributions, and disarmed for good wherever the
 * host stops, drops or fails it (a `ui` then removes the extension's views and presence listeners),
 * so a capability an extension kept cannot outlive it.
 */
export class ExtensionCapabilities {
  readonly #options: Pick<ExtensionHostOptions, 'emit' | 'views' | 'presence' | 'live'>;
  readonly #emitters = new Map<string, Emitter>();
  readonly #uis = new Map<string, UiCapability>();
  readonly #presences: ReturnType<typeof createExtensionPresences>;
  readonly #lives: ReturnType<typeof createExtensionLives>;

  constructor(options: Pick<ExtensionHostOptions, 'emit' | 'views' | 'presence' | 'live'>) {
    this.#options = options;
    this.#presences = createExtensionPresences(options);
    this.#lives = createExtensionLives(options);
  }

  /** Makes the capabilities of the extension `manifest` describes, idle until `arm`. */
  create(manifest: ExtensionManifest): {
    emit: ExtensionEmit;
    ui: ExtensionUi;
    live: ExtensionLive;
  } {
    const emitter = createEmitter({ manifest, sink: this.#options.emit });
    const ui = createUi({ manifest, sink: this.#options.views });
    // The presence module reads the host's option itself: nothing here touches presence, only
    // spreads what that module built beside what writes views.
    const reads = this.#presences.create(manifest);

    this.#emitters.set(manifest.name, emitter);
    this.#uis.set(manifest.name, ui);

    return {
      emit: emitter.emit,
      ui: { ...ui.ui, ...reads },
      live: this.#lives.create(manifest),
    };
  }

  /** Arms both from the checked snapshot, never from the live objects the extension holds. */
  arm(params: { extension: string; snapshot: ContributionSnapshot }): void {
    const { extension, snapshot } = params;

    this.#emitters
      .get(extension)
      ?.arm({ ...snapshot.emittable, entries: snapshot.recorded.entries });
    this.#uis.get(extension)?.arm();
    this.#presences.arm(extension);
    this.#lives.arm(extension);
  }

  /** Ends the extension's capabilities for good; one that never started has none. */
  disarm(extension: string): void {
    this.#emitters.get(extension)?.disarm();
    this.#uis.get(extension)?.disarm();
    this.#presences.disarm(extension);
    this.#lives.disarm(extension);
  }

  /** Ends every extension's capabilities: the host is closing. */
  disarmAll(): void {
    this.#emitters.forEach((emitter) => emitter.disarm());
    this.#uis.forEach((ui) => ui.disarm());
    this.#presences.disarmAll();
    this.#lives.disarmAll();
  }
}
