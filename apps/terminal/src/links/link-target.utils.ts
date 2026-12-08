import { PLAIN_URL_PATTERN } from '@sheavly/protocol/view/view.constants';
import type { ViewLinkTarget } from '@sheavly/protocol/view/view.types';
import { isLinkUrl } from '@sheavly/protocol/view/view-link.utils';

import {
  BROKEN_URL_CHARACTER,
  COMBINING_CHARACTER,
  INVISIBLE_CHARACTER,
  MAX_DRAWN_CHARS,
  MAX_MARKS_PER_BASE,
} from './links.constants.js';

/** Whether `url` holds an invisible or lookalike character, or more combining characters in a row than a view draws. */
function hidesCharacters(url: string): boolean {
  const excess = new RegExp(`(?:${COMBINING_CHARACTER.source}){${MAX_MARKS_PER_BASE + 1}}`, 'u');

  return INVISIBLE_CHARACTER.test(url) || BROKEN_URL_CHARACTER.test(url) || excess.test(url);
}

/**
 * Where a link goes, as text a reader can check: the URL itself, or the kind of target and its
 * id (`attachment:…`, `node:…`, `view:…`). Not escaped: the caller escapes what it draws.
 */
export function linkDestination(target: ViewLinkTarget): string {
  if ('url' in target) return target.url;

  if ('attachment' in target) return `attachment:${target.attachment}`;

  if ('node' in target) return `node:${target.node}`;

  return `view:${target.view}`;
}

/**
 * The URL a terminal may open for `target`, or `undefined`: only a URL target that passes the
 * protocol's own link check (`http`, `https`, `mailto`) and holds no white space, control or
 * format character, and none that a view draws as something else (`INVISIBLE_CHARACTER`, a run of
 * combining characters longer than a view draws): the destination a reader checks is the one that
 * opens. The schema already refuses the first; this checks again at the point of drawing, so a
 * view that did not come through it still never opens a `javascript:` link. A URL is also refused
 * when it holds half of a surrogate pair or `U+FFFC`, or is longer than a view draws
 * (`MAX_DRAWN_CHARS`): a destination that is cut when shown is not one a reader checked.
 */
export function openableUrl(target: ViewLinkTarget): string | undefined {
  if (!('url' in target)) return undefined;

  const { url } = target;

  if (url.length > MAX_DRAWN_CHARS) return undefined;

  return isLinkUrl(url) && PLAIN_URL_PATTERN.test(url) && !hidesCharacters(url) ? url : undefined;
}
