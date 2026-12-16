import type { ReactNode } from 'react';
import type { ViewFrameRender } from '@sheavly/ui-react/provider/provider.types';
import type { DispatchResult } from '@sheavly/ui-runtime/action/action.types';
import type { Catalogue } from '@sheavly/ui-runtime/catalogue/catalogue.types';
import type { UiRuntime } from '@sheavly/ui-runtime/runtime/runtime.types';

/** What `mountDomWith` is given: the catalogue to draw with, and how the page around it is made. */
export type DomMountParams = {
  catalogue: Catalogue<ReactNode>;
  /** The frame each view is drawn in; `plainFrame()` by default, so the owner of a view is text. */
  frame?: ViewFrameRender;
  /** Mounts in `StrictMode`, which renders and mounts everything twice. */
  strict?: boolean;
  /** Told the runtime as a spy, which counts the subscriptions React still holds on it. */
  observe?: (spied: { runtime: UiRuntime; active: () => number }) => void;
};

/** A runtime that remembers what its dispatches and confirms came to. */
export type ActionRecorder = {
  runtime: UiRuntime;
  /** What the latest dispatch or confirm answered since `forget`, or nothing if none has. */
  latest: () => DispatchResult | undefined;
  /** Forgets what was answered, before a step. */
  forget: () => void;
  /** Resolves once every dispatch and confirm that started has answered. */
  idle: () => Promise<void>;
};

/** What a test holds of the installed `ResizeObserver` stand-in. */
export type ResizeStandIn = {
  /** Tells every observer of `element` that it is now `width` pixels wide; wrap it in `act` when React listens. */
  resize: (params: { element: Element; width: number }) => void;
  /** Puts back the global `ResizeObserver` there was. */
  restore: () => void;
};

/** What watches a page while a fixture is mounted: what it found so far, and how to stop. */
export type PageWatch = {
  /** The unsafe things found in what changed since the last time, and the shadow roots made. */
  collect: () => string[];
  stop: () => void;
};

/** The children of the head and the body, as they were before a fixture was mounted. */
export type PageBaseline = { head: Element[]; body: Element[] };

/** The gestures a probe control can be made to ignore. */
export type ProbeGesture = 'press' | 'submit' | 'send' | 'confirm' | 'page' | 'sort';

/**
 * The unsafe ways a probe draws, each what a DOM sweep must refuse by name. Text: HTML, a `style`,
 * a handler, a `javascript:` link, a link with no `rel`, an `iframe` with `srcdoc`, any element
 * (`ProbeFlaws.element`) or attribute (`ProbeFlaws.attribute`) no allow-list names, a hidden
 * character in the text or in an attribute, a shadow root closed or open, an element put into the
 * `head`, one left in the `body` after unmount, and one injected later (a timer, a microtask, a
 * mutation observer). Image: a `data:` source and one that is not a blob. Form: an `action`.
 */
export type ProbeUnsafe =
  | 'inner-html'
  | 'style-attribute'
  | 'handler-attribute'
  | 'javascript-link'
  | 'link-without-rel'
  | 'srcdoc'
  | 'forbidden-element'
  | 'unknown-attribute'
  | 'hidden-character-text'
  | 'hidden-character-attribute'
  | 'closed-shadow-root'
  | 'open-shadow-root'
  | 'head-injection'
  | 'leaked-node'
  | 'timeout-injection'
  | 'microtask-injection'
  | 'observer-injection'
  | 'data-image'
  | 'foreign-image'
  | 'form-action'
  | 'raw-id'
  | 'raw-name'
  | 'raw-class'
  | 'duplicate-id'
  | 'dangling-reference'
  | 'password-input'
  | 'hidden-input'
  | 'credential-autocomplete'
  | 'pattern-redos'
  | 'role-spoof'
  | 'dir-spoof'
  | 'lang-bad'
  | 'tabindex-zero'
  | 'target-self'
  | 'lookalike-link'
  | 'userinfo-link'
  | 'attribute-set-and-removed'
  | 'bidi-added-and-removed'
  | 'adopted-stylesheet';

/** How a probe catalogue is made to fail, so a test can show the mount notices. */
export type ProbeFlaws = {
  /** Controls that do nothing when a user acts on them. */
  ignores?: readonly ProbeGesture[];
  /** A button that carries no `data-press` hook, which a mount cannot find to click. */
  omitsPressHook?: boolean;
  /** A button that carries `data-confirm` and no `data-press`: it looks like a confirm gate, which a plain click must not be sent through the runtime for. */
  carriesConfirmHook?: boolean;
  /** A form whose handler does not call `preventDefault`, so submitting it navigates the page to itself. */
  nativeSubmit?: boolean;
  /** A form that takes what is typed and keeps none of it. */
  dropsFill?: boolean;
  /** Components that draw no error and no field message. */
  hidesErrors?: boolean;
  /** A component that draws something unsafe, as the sweep must refuse it. */
  unsafe?: ProbeUnsafe;
  /** The tag `unsafe: 'forbidden-element'` draws in place of the text. */
  element?: string;
  /** The attribute `unsafe: 'unknown-attribute'` puts on the text. */
  attribute?: { name: string; value: string };
};
