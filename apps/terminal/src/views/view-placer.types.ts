import type { ResolvedView } from '@sheavly/ui-runtime/runtime/runtime.types';

/**
 * A view as the placer says it: the runtime's view as it last stood, and `updates`, how many times
 * it changed since it was first drawn or last written to the scrollback (`(updated N times)`).
 */
export type PlacedView = { view: ResolvedView; updates: number };
