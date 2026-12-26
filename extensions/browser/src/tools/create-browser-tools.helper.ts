import { createBrowserActTools, createBrowserCloseTool } from './browser-act.tool.js';
import { createBrowserConsoleTool } from './browser-console.tool.js';
import { createBrowserHistoryTools } from './browser-history.tool.js';
import { createBrowserKeyTools } from './browser-keys.tool.js';
import { createBrowserPageTools } from './browser-page.tool.js';
import { createBrowserPointerTools } from './browser-pointer.tool.js';
import type { BrowserToolsServices } from './browser-tools.types.js';

/**
 * The eighteen browser tools, over one session: `browser_open`, `browser_navigate`,
 * `browser_snapshot`, `browser_screenshot`, `browser_click`, `browser_type`,
 * `browser_resize`, `browser_extract_text` and `browser_close`. The names are the manifest's `tools`.
 */
export function createBrowserTools(services: BrowserToolsServices) {
  return [
    ...createBrowserPageTools(services),
    ...createBrowserActTools(services),
    ...createBrowserPointerTools(services),
    ...createBrowserKeyTools(services),
    ...createBrowserHistoryTools(services),
    createBrowserConsoleTool(services),
    createBrowserCloseTool(services),
  ];
}
