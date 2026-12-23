import type { RouteName } from '@sheavly/protocol/api/api.types';
import type { RouteAccess } from './route-access.types.js';

/**
 * What the gateway does with each route of the API: forward it or withhold it. It is typed over
 * every `RouteName`, so a route added to the API is a type error here until someone decides, which
 * is the default-deny: nothing is forwarded because nobody looked. The conversation, stored
 * conversation, attachment, live frames, extension and health routes are forwarded; setup, profile, model,
 * credential, workspace-binding, trust and permission routes and the handshake are withheld,
 * because a page that holds a session (and so any script that runs in it) must not be able to
 * write a key, trust a folder or loosen what the agent may run.
 */
export const ROUTE_ACCESS = {
  listConversations: 'forward',
  startConversation: 'forward',
  getConversation: 'forward',
  closeConversation: 'forward',
  switchModel: 'forward',
  renameConversation: 'forward',
  getMessages: 'forward',
  querySkills: 'forward',
  sendPrompt: 'forward',
  yieldPrompt: 'forward',
  getQueue: 'forward',
  setQueue: 'forward',
  stopPrompt: 'forward',
  cancelNode: 'forward',
  messageNode: 'forward',
  answerApproval: 'forward',
  streamChannels: 'forward',
  getTree: 'forward',
  getUsage: 'forward',
  queryHistoryPage: 'forward',
  queryStoredConversations: 'forward',
  reopenConversation: 'forward',
  deleteStoredConversation: 'forward',
  renameStoredConversation: 'forward',
  migrateStoredConversation: 'forward',
  getStoredConversationMigration: 'forward',
  uploadAttachment: 'forward',
  getAttachment: 'forward',
  streamLiveFrames: 'forward',
  callExtensionAction: 'forward',
  getHealth: 'forward',
  getSetup: 'withhold',
  listAdapters: 'withhold',
  listModelCatalog: 'withhold',
  setTerminalSettings: 'withhold',
  getProfile: 'withhold',
  putProfile: 'withhold',
  deleteProfile: 'withhold',
  queryModels: 'withhold',
  getModel: 'withhold',
  putModel: 'withhold',
  deleteModel: 'withhold',
  putCredential: 'withhold',
  deleteCredential: 'withhold',
  checkCredential: 'withhold',
  setDefaultProfile: 'withhold',
  queryWorkspaceProfile: 'withhold',
  bindWorkspace: 'withhold',
  unbindWorkspace: 'withhold',
  queryTrustedWorkspaces: 'withhold',
  trustWorkspace: 'withhold',
  revokeWorkspace: 'withhold',
  queryPermissions: 'withhold',
  setPermissionMode: 'withhold',
  allowCommand: 'withhold',
  revokeCommand: 'withhold',
  queryHandshake: 'withhold',
} as const satisfies Record<RouteName, RouteAccess>;

/**
 * What a path parameter may be: letters, digits and a few punctuation marks, 1 to 128 of them. No
 * percent sign, so nothing is decoded and no escaped slash or dot gets through; `.` and `..` are
 * refused by the request checks before this.
 */
export const PATH_PARAM_PATTERN = /^[A-Za-z0-9._~:@-]{1,128}$/;

/** The longest value of a query key a route may be sent (an upload's file name). */
export const MAX_QUERY_VALUE_LENGTH = 1024;

/**
 * The most bytes of a JSON body, as the backend limits it (`MAX_BODY_BYTES` of the backend's
 * API constants), so the gateway refuses what the backend would, before forwarding it. The two
 * numbers are kept equal by hand: an app may not import another app.
 */
export const MAX_JSON_BODY_BYTES = 5_000_000;
