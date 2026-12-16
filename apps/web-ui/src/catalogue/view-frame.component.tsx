import type { AttributionFrameProps } from './catalogue.types.js';

/**
 * The frame the web UI gives `UiRuntimeProvider` (spec §8.3): what makes a view tell whose it is.
 * The header is the UI's own, built from `attribution` and never from the view, so an extension
 * cannot draw one of its own above its content. The label (`⬡ owner — title`) is isolated in a
 * `<bdi>`, so right-to-left letters in a title cannot reorder what is drawn around it, and the
 * region is named by the owner, which the runtime stamps and an extension cannot choose. A pure
 * function of its props: the provider calls it while the view renders, so it holds no hook.
 */
export function ViewFrame(props: AttributionFrameProps) {
  const { attribution, children } = props;

  return (
    <section
      className="sw-view"
      aria-label={attribution.owner}
      data-owner-kind={attribution.ownerKind}
    >
      <header className="sw-view-header">
        <bdi dir="auto">{attribution.label}</bdi>
      </header>
      <div className="sw-view-body">{children}</div>
    </section>
  );
}
