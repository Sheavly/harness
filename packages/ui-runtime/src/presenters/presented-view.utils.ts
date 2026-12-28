import type { AuthoredComponent } from '@sheavly/ui/authoring/authoring.types';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import type { ViewComponent } from '@sheavly/protocol/view/view.types';
import {
  HARNESS_OWNER,
  MAX_PRESENTED_TITLE_CHARS,
  UNSHOWN_ITEM_TEXT,
} from './presenters.constants.js';
import type { PresentedView } from './presenters.types.js';
import { shownLine } from './shown-text.utils.js';

/** What a view key may hold after the kind: the name of the thing, lowercase, with anything else as `-`. */
function slugOf(name: string): string {
  const slug = name.toLowerCase().replaceAll(/[^a-z0-9_-]/g, '-');

  return slug.slice(0, 100);
}

/** The key of the view of one thing: `<kind>.<name>`, valid whatever the name (an item's or approval's id) holds. */
export function viewKeyOf(params: { kind: string; name: string }): string {
  return `${params.kind}.${slugOf(params.name)}`;
}

/** The view that says the item could not be shown: what is made when no form of it fits. */
function unshownRoot(): ViewComponent {
  const normalised = normaliseView(ui.text({ content: UNSHOWN_ITEM_TEXT, tone: 'muted' }));

  return normalised.ok ? normalised.view : { type: 'text', content: UNSHOWN_ITEM_TEXT };
}

/**
 * The root of a presented view. `build(false)` is the full form, with markdown; if the wire
 * refuses it (markdown over a cap of the host's rule, a bound broken), `build(true)` is the form
 * with plain text instead; and if that is refused too, a line that says so. A presenter never
 * throws and never loses the item: it loses detail and says so.
 */
function normalisedRoot(build: (plain: boolean) => AuthoredComponent): ViewComponent {
  for (const plain of [false, true]) {
    const normalised = normaliseView(build(plain));

    if (normalised.ok) return normalised.view;
  }

  return unshownRoot();
}

/** What `attempt` made: the value, or that producing it threw. */
type Attempt<Value> = { made: true; value: Value } | { made: false; thrown: 'error' | 'value' };

/**
 * Runs `produce` and never throws. The one place a presenter's work is guarded: what a presenter
 * reads is untrusted data and may throw anything while it is read (a getter, a `toJSON`, a stack
 * overflow, a field that is not the type it claims), and its contract is a view, so every throw
 * is a refusal and nothing is kept of it.
 */
function attempt<Value>(produce: () => Value): Attempt<Value> {
  try {
    return { made: true, value: produce() };
  } catch (caughtError) {
    // Anything may be thrown by the data's own code, so every throw is a refusal. Only whether it
    // was an `Error` is kept: its message and cause are the data's own text and are never read.
    return { made: false, thrown: caughtError instanceof Error ? 'error' : 'value' };
  }
}

/** The view that says an item could not be shown: its key, a line, and no action. */
function unshownView(params: {
  key: string;
  surface: PresentedView['surface'];
  title?: string;
}): PresentedView {
  const { key, surface, title } = params;

  return presentedView({
    key,
    surface,
    ...(title === undefined ? {} : { title }),
    build: () => ui.text({ content: UNSHOWN_ITEM_TEXT, tone: 'muted' }),
  });
}

/**
 * What every exported presenter goes through: `present`, and when it throws (a malformed item, a
 * cycle, a stack overflow, a field that is missing) `fallback`, and when that throws or is absent
 * a view that says the item could not be shown, keyed by the item's id when that is a string. A
 * presenter never throws and never returns nothing but where `present` itself does (reasoning).
 * A `fallback` may offer less than `present` would, never more, and may decline with `undefined`.
 * `idOf` is how the item names itself; a view of the whole conversation (the task tree, usage) has
 * none and is keyed by its kind.
 */
export function presentSafely<Made extends PresentedView | undefined>(params: {
  kind: string;
  surface: PresentedView['surface'];
  title?: string;
  idOf?: () => unknown;
  present: () => Made;
  fallback?: () => PresentedView | undefined;
}): Made | PresentedView {
  const { kind, surface, title, idOf, present, fallback } = params;
  const made = attempt(present);

  if (made.made) return made.value;

  const named = idOf === undefined ? undefined : attempt(idOf);
  const id = named?.made ? named.value : undefined;
  const key =
    idOf === undefined ? kind : viewKeyOf({ kind, name: typeof id === 'string' ? id : 'unknown' });
  const degraded = fallback === undefined ? undefined : attempt(fallback);

  if (degraded?.made && degraded.value !== undefined) return degraded.value;

  return unshownView({ key, surface, ...(title === undefined ? {} : { title }) });
}

/**
 * A view owned by the harness: its header, and its root through `normalisedRoot`. The title is
 * untrusted text and is made one safe line within the title bound.
 */
export function presentedView(params: {
  key: string;
  surface: PresentedView['surface'];
  title?: string;
  anchor?: PresentedView['anchor'];
  build: (plain: boolean) => AuthoredComponent;
}): PresentedView {
  const { key, surface, title, anchor, build } = params;
  const shownTitle =
    title === undefined
      ? undefined
      : shownLine({ text: title, maxChars: MAX_PRESENTED_TITLE_CHARS }).text;

  return {
    owner: HARNESS_OWNER,
    key,
    surface,
    ...(shownTitle === undefined || shownTitle === '' ? {} : { title: shownTitle }),
    ...(anchor === undefined ? {} : { anchor }),
    root: normalisedRoot(build),
  };
}
