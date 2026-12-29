import { ViewFrame } from '../catalogue/view-frame.component.js';
import type { AttributionFrameProps } from '../catalogue/catalogue.types.js';

/**
 * The frame the conversation page gives its runtime. In a chat, what the harness owns (a reply, a
 * tool card, what the user sent, an approval) is the conversation itself, so `⬡ harness` above
 * every message is noise: such a view is headed by its title alone (`You`) and by nothing when it
 * has none. An extension's view is drawn by the plain `ViewFrame` and keeps its owner mark: that
 * is a security property (spec §8.3), and it holds for an extension named `harness` too, whose
 * `attributionOf` owner is `extension harness`, an extension kind here. The plain frame stays the
 * one the conformance suites prove; only the chat relaxes it, and only for the harness.
 */
export function ChatViewFrame(props: AttributionFrameProps) {
  const { attribution, children } = props;

  if (attribution.ownerKind === 'extension') return <ViewFrame {...props} />;

  return (
    <div
      className="sw-view"
      role="group"
      aria-label={attribution.owner}
      data-owner-kind={attribution.ownerKind}
    >
      {attribution.title !== undefined && (
        <div className="sw-view-header">
          <bdi dir="auto">{attribution.title}</bdi>
        </div>
      )}
      <div className="sw-view-body">{children}</div>
    </div>
  );
}
