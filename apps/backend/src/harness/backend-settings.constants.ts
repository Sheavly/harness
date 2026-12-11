/** The namespace of the backend's own settings in the global settings file, as an extension's is. */
export const BACKEND_SETTING_PREFIX = 'backend.';

/**
 * The backend's settings a user can put in the global settings file, each with the environment
 * variable it overrides it with. `list` marks a comma-separated string: the file holds scalars
 * only, so a list is written as in the environment. The server's own settings (where it listens,
 * its token), `SHEAVLY_HOME` and the debugging switches are not here: they stay environment-only.
 */
export const BACKEND_SETTINGS = [
  { key: 'backend.max-turns', env: 'MAX_TURNS', list: false },
  { key: 'backend.max-idle-sub-agents', env: 'MAX_IDLE_SUB_AGENTS', list: false },
  { key: 'backend.idle-sub-agent-timeout-ms', env: 'IDLE_SUB_AGENT_TIMEOUT_MS', list: false },
  { key: 'backend.summary', env: 'SUMMARY', list: false },
  { key: 'backend.web-fetch', env: 'WEB_FETCH', list: false },
  { key: 'backend.web-search', env: 'WEB_SEARCH', list: false },
  { key: 'backend.web-search-backends', env: 'WEB_SEARCH_BACKENDS', list: true },
  { key: 'backend.context-window', env: 'CONTEXT_WINDOW', list: false },
  { key: 'backend.model-response-timeout-ms', env: 'MODEL_RESPONSE_TIMEOUT_MS', list: false },
  { key: 'backend.model-retries', env: 'MODEL_RETRIES', list: false },
  { key: 'backend.model-retry-delay-ms', env: 'MODEL_RETRY_DELAY_MS', list: false },
  { key: 'backend.model-offline-timeout-ms', env: 'MODEL_OFFLINE_TIMEOUT_MS', list: false },
  { key: 'backend.model-probe-urls', env: 'MODEL_PROBE_URLS', list: true },
] as const;
