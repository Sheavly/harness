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

/** The gestures a probe control can be made to ignore. */
export type ProbeGesture = 'press' | 'submit' | 'send' | 'confirm' | 'page' | 'sort';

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
};
