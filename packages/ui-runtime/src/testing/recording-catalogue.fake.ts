import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { Catalogue } from '../catalogue/catalogue.types.js';
import { defineCatalogue } from '../catalogue/catalogue.utils.js';

/**
 * A catalogue that draws each component as its type name (`stack[text,button]` for a stack of a
 * text and a button) and records every type it was called with, in order: what a test reads to see
 * what reached a UI's code.
 */
export function recordingCatalogue(): { catalogue: Catalogue<string>; calls: string[] } {
  const calls: string[] = [];
  const record = (params: { component: ViewComponent; children: () => string[] }): string => {
    const { component, children } = params;

    calls.push(component.type);

    const drawn = children();

    return drawn.length > 0 ? `${component.type}[${drawn.join(',')}]` : component.type;
  };

  const catalogue = defineCatalogue<string>({
    stack: record,
    section: record,
    divider: record,
    text: record,
    code: record,
    list: record,
    table: record,
    kv: record,
    progress: record,
    link: record,
    image: record,
    log: record,
    button: record,
    form: record,
    choice: record,
    confirm: record,
  });

  return { catalogue, calls };
}
