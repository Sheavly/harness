import type { AttributionFrameProps } from './catalogue.types.js';

/**
 * The frame the web UI gives `UiRuntimeProvider` (spec §8.3): what makes a view tell whose it is.
 * The header is the UI's own, built from `attribution` and never from the view, so an extension
 * cannot draw one of its own above its content. The label (`⬡ owner — title`) is isolated in a
 * `<bdi>`, so right-to-left letters in a title cannot reorder what is drawn around it, and the
 * group is named by the owner, which the runtime stamps and an extension cannot choose. It is a
 * group and not a landmark: two views of one extension would otherwise be two regions with one
 * name, a list of identical places for a screen reader to offer; and its header is a `div`, since
 * a `header` outside a section or an article is a banner landmark, one more for every view. A pure
 * function of its props: the provider calls it while the view renders, so it holds no hook.
 */
export function ViewFrame(props: AttributionFrameProps) {
  const { attribution, children } = props;

  return (
    <div
      className="sw-view"
      role="group"
      aria-label={attribution.owner}
      data-owner-kind={attribution.ownerKind}
    >
      <div className="sw-view-header">
        <bdi dir="auto">{attribution.label}</bdi>
      </div>
      <div className="sw-view-body">{children}</div>
    </div>
  );
}
