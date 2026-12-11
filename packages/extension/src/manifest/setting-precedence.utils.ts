import type { SettingLayerName } from '../host/setting-layers.types.js';
import { DEFAULT_SETTING_PRECEDENCE, LAYER_ORDERS, USER_LAYERS } from './manifest.constants.js';
import type { SettingPrecedence } from './manifest.types.js';

/** The precedence names of the layer-order table, in the order it lists them. */
export function settingPrecedenceNames(): SettingPrecedence[] {
  return Object.keys(LAYER_ORDERS) as SettingPrecedence[];
}

/** The layers in the order `precedence` reads them, strongest first. */
export function layerOrderOf(precedence: SettingPrecedence): readonly SettingLayerName[] {
  return LAYER_ORDERS[precedence];
}

/**
 * The layer order `setting` is read in. The manifest check already refuses a workspace-first order
 * on a setting that is not a restricted project one, but an extension handed to the layering
 * before it is sealed can claim any `precedence`; such a claim reads in the default order, so an
 * untrusted repository never outranks the user whatever an extension says of itself.
 */
export function effectiveLayerOrder(setting: {
  precedence: SettingPrecedence;
  scope: 'user' | 'project';
  restricted: boolean;
}): readonly SettingLayerName[] {
  const allowed = setting.restricted && setting.scope === 'project';

  return layerOrderOf(
    workspaceOutranksUser(setting.precedence) && !allowed
      ? DEFAULT_SETTING_PRECEDENCE
      : setting.precedence,
  );
}

/**
 * Whether `precedence` reads the workspace's layer before one of the user's own: the one property
 * of an order that decides whether a repository can override the user, so what the manifest asks
 * of such a setting is derived from the table and never from a list of names.
 */
export function workspaceOutranksUser(precedence: SettingPrecedence): boolean {
  const order = layerOrderOf(precedence);
  const workspace = order.indexOf('workspace');

  return USER_LAYERS.some((layer) => workspace < order.indexOf(layer));
}
