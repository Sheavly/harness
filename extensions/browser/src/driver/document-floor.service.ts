import { mayReach, narrower } from '../url-policy/ip-address.utils.js';
import { reachOfNewDocument } from '../url-policy/initiator-reach.utils.js';
import type { AddressClass } from '../url-policy/url-policy.types.js';

/**
 * The narrowest reach of every document any frame of one page has run. A frame can be gone before
 * the request it made reaches the route, so what exists when a request is routed cannot say who
 * made it: a page-made navigation reaches no further than this floor either. It only ever narrows.
 * A page is never taken to a more private place (`wouldUpgrade`): the driver puts a brand-new page,
 * with a new floor, in its place instead.
 */
export class DocumentFloor {
  private reach: AddressClass = 'loopback';

  /** A frame has come to run the document at `url`. */
  note(url: string): void {
    const reach = reachOfNewDocument(url);

    if (reach !== null) {
      this.reach = narrower({ first: this.reach, second: reach });
    }
  }

  /** `reach` held to the floor. */
  holds(reach: AddressClass): AddressClass {
    return narrower({ first: reach, second: this.reach });
  }

  /** Whether a document at `scope` is more private than some document this page has run. */
  wouldUpgrade(scope: AddressClass): boolean {
    return !mayReach({ reach: this.reach, scope });
  }
}
