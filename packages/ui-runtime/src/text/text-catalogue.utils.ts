import { viewText } from '@sheavly/protocol/view/view-text.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import type { Catalogue, RenderContext } from '../catalogue/catalogue.types.js';
import { defineCatalogue } from '../catalogue/catalogue.utils.js';
import { withLiveLogs } from './text-live.utils.js';

/**
 * Every renderer of the text catalogue is the protocol's `viewText`: the canonical text of a
 * component is defined once, with its subtree, so this draws a whole subtree at its root and never
 * asks for the children (the lazy `children()` is what lets it). A rule of the text therefore
 * changes in the protocol and nowhere else. A bound log in the subtree is first replaced by an
 * inline log of the lines the context's reader has for its source, which the same `viewText` draws.
 */
function canonicalText(params: {
  component: ViewComponent;
  context: RenderContext<string>;
}): string {
  return viewText(withLiveLogs({ component: params.component, live: params.context.live }));
}

/**
 * The text UI's catalogue: a `Catalogue<string>` with a renderer for each of the 16 core
 * components, each their canonical text. It registers no extended component, so everything beyond
 * the core reaches it degraded by `resolve`. It is the reference implementation the conformance
 * suite runs first.
 */
export function textCatalogue(): Catalogue<string> {
  return defineCatalogue<string>({
    stack: canonicalText,
    section: canonicalText,
    divider: canonicalText,
    text: canonicalText,
    code: canonicalText,
    list: canonicalText,
    table: canonicalText,
    kv: canonicalText,
    progress: canonicalText,
    link: canonicalText,
    image: canonicalText,
    log: canonicalText,
    button: canonicalText,
    form: canonicalText,
    choice: canonicalText,
    confirm: canonicalText,
  });
}
