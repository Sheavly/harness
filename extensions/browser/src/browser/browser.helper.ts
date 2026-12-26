import { SUB_AGENTS } from '@sheavly/agents/agents/agents.utils';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import {
  APPROVALS,
  BACKGROUND_TASKS,
  MAIN_SESSION,
} from '@sheavly/extension/run-services/run-services.utils';
import { openOriginApprovals } from '../approval/origin-approvals.helper.js';
import { findBrowserExecutable } from '../driver/browser-executable.helper.js';
import { CLOSE_GRACE_MS } from '../driver/driver.constants.js';
import { PlaywrightDriver } from '../driver/playwright-driver.service.js';
import { makeProfileDir, removeProfileDir } from '../driver/profile-dir.helper.js';
import {
  BROWSER_WORK_KIND,
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_REQUEST_TIMEOUT_MS,
} from '../session/browser-sessions.constants.js';
import { BrowserSessions } from '../session/browser-sessions.service.js';
import { readBrowserSettings } from '../settings/browser-settings.helper.js';
import { createBrowserTools } from '../tools/create-browser-tools.helper.js';
import type { BrowserExtensionOptions } from './browser.types.js';

// src/browser/ and dist/browser/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * Browser tools for agents. It reads its settings when it activates, so a setting of the wrong
 * type fails the activation and not the first page. Its one browser is background work of the
 * kind `browser.session`, owned by the main session, started on first use and ended when the
 * session ends, when it is cancelled or when the extension is deactivated. It contributes the eighteen
 * browser tools, which share that one browser.
 */
export function createBrowserExtension(options: BrowserExtensionOptions = {}): Extension {
  const { driver = new PlaywrightDriver(), sandbox = true, onProblem = () => undefined } = options;
  let sessions: BrowserSessions | undefined;

  return defineExtension({
    manifest,
    activate: ({ services, settings }) => {
      const config = readBrowserSettings(settings);

      const opened = new BrowserSessions({
        driver,
        sandbox,
        onProblem,
        settings: config,
        tasks: services.get(BACKGROUND_TASKS),
        ownerSession: services.get(MAIN_SESSION).id,
        gate: openOriginApprovals({
          approvals: services.get(APPROVALS),
          settings: config,
          onProblem,
        }),
        findExecutable: (configured) => findBrowserExecutable({ configured }),
        makeProfileDir: () => makeProfileDir({ onProblem }),
        removeProfileDir,
        closeGraceMs: CLOSE_GRACE_MS,
        requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
        maxResponseBytes: DEFAULT_MAX_RESPONSE_BYTES,
      });

      sessions = opened;

      const tools = createBrowserTools({ sessions: opened, settings: config, onProblem });

      // Last, once nothing after it can fail: what is shared reaches sub-agents at once. They get
      // the same tools over the same session, so one browser, one policy and one set of answers
      // serve the main run and every sub-agent, and calls take turns on its one page.
      services.get(SUB_AGENTS).share({ tools });

      return {
        tools,
        workKinds: [
          {
            name: BROWSER_WORK_KIND,
            description: 'The browser of a session: one browser, kept until the session ends.',
            completion: 'service',
          },
        ],
      };
    },
    deactivate: async () => {
      await sessions?.dispose();
    },
  });
}
