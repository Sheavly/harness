import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { browserOf, runBrowserAction } from './browser-action.helper.js';
import { MAX_TYPED_CHARACTERS } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, screenshotDescription } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';
import { createBrowserClickTool } from './browser-click.tool.js';
import { createBrowserResizeTool } from './browser-device.tool.js';
import { refField } from './input-schemas.validator.js';

/** `browser_screenshot`: a picture of the window, as an image the model can see. */
function createScreenshotTool(services: BrowserToolsServices) {
  const { maxScreenshotBytes } = services.settings;

  return defineTool({
    name: 'browser_screenshot',
    description: screenshotDescription(maxScreenshotBytes),
    inputSchema: z.strictObject({}),
    execute: ({ signal, context }) =>
      runBrowserAction({
        services,
        tool: 'browser_screenshot',
        execution: { signal, context },
        needsBrowser: true,
        run: async (page) => {
          const bytes = await page.screenshot({ maxBytes: maxScreenshotBytes, signal });
          const location = await page.location();

          return {
            content: describeAction({
              done: 'A picture of the browser window is attached.',
              location,
            }),
            attachments: [
              {
                mediaType: 'image/jpeg',
                name: 'screenshot.jpg',
                data: Buffer.from(bytes).toString('base64'),
              },
            ],
          };
        },
      }),
  });
}

/** `browser_type`: types into the element a snapshot named. The text is never repeated back. */
function createTypeTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_type',
    description: BROWSER_PROMPTS.type,
    inputSchema: z.strictObject({
      ref: refField.describe(BROWSER_PROMPTS.ref),
      text: z.string().max(MAX_TYPED_CHARACTERS).describe(BROWSER_PROMPTS.text),
      submit: z.boolean().optional().describe(BROWSER_PROMPTS.submit),
    }),
    execute: async ({ input, signal, context }) => {
      const submit = input.submit ?? false;
      const location = await runBrowserAction({
        services,
        tool: 'browser_type',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.type({ ref: input.ref, text: input.text, submit, signal }),
      });

      return describeAction({
        location,
        done: `Typed ${input.text.length} characters${submit ? ' and pressed Enter' : ''}.`,
      });
    },
  });
}

/** `browser_close`: ends the browser, and with it every cookie and everything it stored. */
export function createBrowserCloseTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_close',
    description: BROWSER_PROMPTS.close,
    inputSchema: z.strictObject({}),
    execute: async ({ signal, context }) => {
      const browser = browserOf({ services, execution: { signal, context } });
      const wasOpen = browser.isRunning();

      await browser.close();

      return wasOpen ? 'The browser is closed.' : 'No browser was open.';
    },
  });
}

/** The tools that act on the open page and close it. */
export function createBrowserActTools(services: BrowserToolsServices) {
  return [
    createScreenshotTool(services),
    createBrowserClickTool(services),
    createTypeTool(services),
    createBrowserResizeTool(services),
  ];
}
