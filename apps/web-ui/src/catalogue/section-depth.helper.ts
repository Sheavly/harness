import { createContext, useContext } from 'react';

/**
 * How many sections hold the one being drawn. A section's `level` is relative to its container
 * (spec §8.2): the heading it draws is its level plus this depth, so a section inside a section
 * is one level below it whatever `level` each names. The children of a section are rendered by
 * the runtime and passed in as elements, and they read this context where they are drawn, below
 * the provider, so no prop has to carry it.
 */
const SectionDepthContext = createContext(0);

export const SectionDepthProvider = SectionDepthContext.Provider;

/** The number of sections around the component being drawn: 0 for one at the top of a view. */
export function useSectionDepth(): number {
  return useContext(SectionDepthContext);
}
