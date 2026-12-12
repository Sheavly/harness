import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';

/**
 * The same runtime, counting the subscriptions made to it that are still active: a component that
 * leaves one behind on unmount shows as `active()` above zero. Every call goes to `runtime`.
 */
export function spyRuntime(runtime: UiRuntime): { runtime: UiRuntime; active: () => number } {
  let active = 0;

  const counted = (stop: () => void): (() => void) => {
    let stopped = false;

    active += 1;

    return () => {
      if (!stopped) active -= 1;

      stopped = true;
      stop();
    };
  };

  const spied: UiRuntime = {
    capabilities: () => runtime.capabilities(),
    widthClass: () => runtime.widthClass(),
    views: (surface) => runtime.views(surface),
    view: (ref) => runtime.view(ref),
    resolve: (node) => runtime.resolve(node),
    subscribeView: (params) => counted(runtime.subscribeView(params)),
    subscribeSurface: (params) => counted(runtime.subscribeSurface(params)),
    subscribeState: (listener) => counted(runtime.subscribeState(listener)),
    state: () => runtime.state(),
    resync: () => {
      runtime.resync();
    },
    diagnostics: () => runtime.diagnostics(),
    live: () => ({
      subscribe: (params) => counted(runtime.live().subscribe(params)),
      snapshot: (params) => runtime.live().snapshot(params),
      isLive: (params) => runtime.live().isLive(params),
      hasLive: () => runtime.live().hasLive(),
    }),
    local: () => runtime.local(),
    actions: () => runtime.actions(),
    close: () => {
      runtime.close();
    },
  };

  return { runtime: spied, active: () => active };
}
