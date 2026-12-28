import { createBrowserActTools, createBrowserCloseTool } from './browser-act.tool.js';
import { createBrowserConsoleTool } from './browser-console.tool.js';
import { createBrowserHistoryTools } from './browser-history.tool.js';
import { createBrowserKeyTools } from './browser-keys.tool.js';
import { createBrowserPageTools } from './browser-page.tool.js';
import { createBrowserPointerTool } from './browser-pointer.tool.js';
import { createBrowserTouchTool } from './browser-touch.tool.js';
import type { BrowserToolsServices } from './browser-tools.types.js';

/**
 * The fifteen browser tools, over a fleet, each call on the browser of its own session: `browser_open`, `browser_navigate`,
 * `browser_snapshot`, `browser_extract_text`, `browser_screenshot`, `browser_click`,
 * `browser_type`, `browser_resize`, `browser_pointer`, `browser_keyboard`, `browser_select`,
 * `browser_touch`, `browser_history`, `browser_console` and `browser_close`. The names are the
 * manifest's `tools`.
 */
export function createBrowserTools(services: BrowserToolsServices) {
  return [
    ...createBrowserPageTools(services),
    ...createBrowserActTools(services),
    createBrowserPointerTool(services),
    ...createBrowserKeyTools(services),
    createBrowserTouchTool(services),
    ...createBrowserHistoryTools(services),
    createBrowserConsoleTool(services),
    createBrowserCloseTool(services),
  ];
}
