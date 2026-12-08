import { PLAIN_URL_PATTERN } from '@sheavly/protocol/view/view.constants';
import type { ViewLinkTarget } from '@sheavly/protocol/view/view.types';
import { isLinkUrl } from '@sheavly/protocol/view/view-link.utils';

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
 * format character. The schema already refuses the rest; this checks again at the point of
 * drawing, so a view that did not come through it still never opens a `javascript:` link.
 */
export function openableUrl(target: ViewLinkTarget): string | undefined {
  if (!('url' in target)) return undefined;

  const { url } = target;

  return isLinkUrl(url) && PLAIN_URL_PATTERN.test(url) ? url : undefined;
}
