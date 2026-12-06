/**
 * Who a view belongs to, as a UI must show it (spec §8.3). `ownerKind` says whether the harness or
 * an extension placed it (a UI may style the harness apart); `owner` is the name shown after the
 * mark: `harness`, or the extension's name, written `extension harness` when an extension is
 * named `harness`, so it never reads as the harness's own. `title` is the view's title made safe
 * (one line, no control, escape, bidi-control or zero-width character, bounded), absent when the
 * view has none or nothing of it is left; `label` is the canonical one-line frame text, `⬡ owner`
 * or `⬡ owner — title`. Right-to-left letters in a title can still reorder a label visually in a
 * browser: a web frame isolates it (`dir="auto"` with `unicode-bidi: isolate`, or `<bdi>`).
 */
export type Attribution = {
  ownerKind: 'harness' | 'extension';
  owner: string;
  title?: string;
  label: string;
};
