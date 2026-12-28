import { SUB_AGENTS } from '@sheavly/agents/agents/agents.utils';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import {
  APPROVALS,
  BACKGROUND_TASKS,
  MAIN_SESSION,
  SESSION_INFO,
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
  MAX_BROWSERS,
} from '../session/browser-sessions.constants.js';
import { BrowserFleet } from '../session/browser-fleet.service.js';
import { BrowserSessions } from '../session/browser-sessions.service.js';
import { readBrowserSettings } from '../settings/browser-settings.helper.js';
import { createBrowserTools } from '../tools/create-browser-tools.helper.js';
import type { BrowserExtensionOptions } from './browser.types.js';

// src/browser/ and dist/browser/ are both two levels below the workspace root.
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

/**
 * Browser tools for agents. It reads its settings when it activates, so a setting of the wrong
 * type fails the activation and not the first page. Each agent session (the main one and every
 * sub-agent) gets a browser of its own, background work of the kind `browser.session` owned by
 * that session, started on its first call and ended when that session ends or is released, when
 * the work is cancelled or when the extension is deactivated. At most `MAX_BROWSERS` are alive at
 * once. What stays shared is the user's answers about origins, the block and allow lists and the
 * settings. It contributes the fifteen browser tools.
 */
export function createBrowserExtension(options: BrowserExtensionOptions = {}): Extension {
  const { driver = new PlaywrightDriver(), sandbox = true, onProblem = () => undefined } = options;
  let fleet: BrowserFleet | undefined;

  return defineExtension({
    manifest,
    activate: ({ services, settings }) => {
      const config = readBrowserSettings(settings);
      const tasks = services.get(BACKGROUND_TASKS);
      // The user's answers about an origin hold for every agent; each browser has a gate of its own
      // over them (`forAgent`), so what one agent visited never opens a page of another.
      const shared = openOriginApprovals({
        approvals: services.get(APPROVALS),
        settings: config,
        onProblem,
      });
      const opened = new BrowserFleet({
        main: services.get(MAIN_SESSION).id,
        max: MAX_BROWSERS,
        create: ({ session, takeSlot }) =>
          new BrowserSessions({
            driver,
            sandbox,
            onProblem,
            gate: shared.forAgent(session),
            tasks,
            takeSlot,
            settings: config,
            ownerSession: session,
            findExecutable: (configured) => findBrowserExecutable({ configured }),
            makeProfileDir: () => makeProfileDir({ onProblem }),
            removeProfileDir,
            closeGraceMs: CLOSE_GRACE_MS,
            requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
            maxResponseBytes: DEFAULT_MAX_RESPONSE_BYTES,
          }),
      });

      fleet = opened;
      // The scope stops this subscription when the extension is disarmed.
      services.get(SESSION_INFO).onLifecycle((update) => {
        if (update.type === 'session_ended' || update.type === 'session_released') {
          opened.endSession(update.session.id).catch(onProblem);
        }
      });

      const tools = createBrowserTools({ browsers: opened, settings: config, onProblem });

      // Last, once nothing after it can fail: what is shared reaches sub-agents at once. They get
      // the same tools over the same fleet, and each call uses the browser of the session that made
      // it, so a sub-agent never touches the page of another agent.
      services.get(SUB_AGENTS).share({ tools });

      return {
        tools,
        workKinds: [
          {
            name: BROWSER_WORK_KIND,
            description: 'The browser of an agent session: kept until that session ends.',
            completion: 'service',
          },
        ],
      };
    },
    deactivate: async () => {
      await fleet?.dispose();
    },
  });
}
