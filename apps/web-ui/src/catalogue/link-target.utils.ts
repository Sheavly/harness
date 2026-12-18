import { linkTargetText } from '@sheavly/protocol/view/view-text-inline.utils';
import { isLinkUrl } from '@sheavly/protocol/view/view-link.utils';
import { PLAIN_URL_PATTERN } from '@sheavly/protocol/view/view.constants';
import type { ViewLinkTarget } from '@sheavly/protocol/view/view.types';
import type { LinkDestination } from './catalogue.types.js';

/**
 * Where a link goes, and what is printed of it. The destination is always printed, whatever the
 * label says. An address the browser may follow is `http`, `https` or `mailto`, held to the rules
 * of the wire again here, since a link is the one place a view's string becomes an `href`, and then
 * to more: an address that names a user (`https://good.test@evil.test`), a `mailto:` that carries
 * a query (a hidden `cc` or `bcc`) or a percent-escape, and an address that does not parse are
 * only shown, never followed. What is followed and what is printed is the address as the browser
 * reads it (`URL.href`), so a host in another script is printed as the punycode it really is.
 * An attachment, a node and a view are shown by name: opening one is the shell's job.
 */
export function linkDestinationOf(target: ViewLinkTarget): LinkDestination {
  const shownOnly: LinkDestination = { kind: 'text', shown: linkTargetText(target) };

  if (!('url' in target)) {
    return shownOnly;
  }

  const { url } = target;

  if (!PLAIN_URL_PATTERN.test(url) || !isLinkUrl(url)) {
    return shownOnly;
  }

  const parsed = new URL(url);

  if (parsed.username !== '' || parsed.password !== '') {
    return shownOnly;
  }

  if (parsed.protocol === 'mailto:') {
    const plain =
      parsed.search === '' &&
      parsed.hash === '' &&
      !parsed.pathname.includes('%') &&
      !parsed.pathname.includes(',');

    return plain
      ? { kind: 'anchor', href: parsed.href, shown: parsed.href, external: false }
      : shownOnly;
  }

  return { kind: 'anchor', href: parsed.href, shown: parsed.href, external: true };
}
