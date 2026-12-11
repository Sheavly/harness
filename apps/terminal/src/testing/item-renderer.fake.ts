import { stripVTControlCharacters } from 'node:util';
import type { ChatItem } from '../transcript/transcript.types.js';
import type { ModelNames } from '../render/model-names.service.js';
import { Renderer } from '../render/render.service.js';
import type { Look } from '../render/render.types.js';

/**
 * Test-only: a renderer on `look` that is told items with `hear`, in order, and what it has
 * written so far without styling (`out`).
 */
export function itemRenderer(look: Look, names?: ModelNames) {
  const written: string[] = [];
  const renderer = new Renderer(
    (text) => written.push(text),
    look,
    { write: (text) => written.push(text), end: () => undefined },
    names,
  );

  return {
    renderer,
    hear: (...items: ChatItem[]) => {
      for (const item of items) renderer.item(item);
    },
    out: () => stripVTControlCharacters(written.join('')),
    /** Everything written as it was, styling and any escape sequence included. */
    raw: () => written.join(''),
  };
}
