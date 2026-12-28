import { z } from 'zod';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ELEMENT_REF_PATTERN, VIEWPORT_LIMITS } from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { MAX_TYPED_CHARACTERS } from './browser-tools.constants.js';
import {
  BROWSER_PROMPTS,
  RESIZE_DESCRIPTION,
  screenshotDescription,
} from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';

/** A reference as a snapshot writes it: letters and digits only, so it can name nothing else. */
const refSchema = z.string().regex(ELEMENT_REF_PATTERN).describe(BROWSER_PROMPTS.ref);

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

/** `browser_click`: clicks the element a snapshot named. */
function createClickTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_click',
    description: BROWSER_PROMPTS.click,
    inputSchema: z.strictObject({ ref: refSchema }),
    execute: async ({ input, signal, context }) => {
      const location = await runBrowserAction({
        services,
        tool: 'browser_click',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.click({ ref: input.ref, signal }),
      });

      return describeAction({ done: 'Clicked.', location });
    },
  });
}

/** `browser_type`: types into the element a snapshot named. The text is never repeated back. */
function createTypeTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_type',
    description: BROWSER_PROMPTS.type,
    inputSchema: z.strictObject({
      ref: refSchema,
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

/** `browser_resize`: sets the size of the page area, within named limits. */
function createResizeTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_resize',
    description: RESIZE_DESCRIPTION,
    inputSchema: z.strictObject({
      width: z
        .number()
        .int()
        .min(VIEWPORT_LIMITS.minWidth)
        .max(VIEWPORT_LIMITS.maxWidth)
        .describe(BROWSER_PROMPTS.width),
      height: z
        .number()
        .int()
        .min(VIEWPORT_LIMITS.minHeight)
        .max(VIEWPORT_LIMITS.maxHeight)
        .describe(BROWSER_PROMPTS.height),
    }),
    execute: async ({ input, signal, context }) => {
      const location = await runBrowserAction({
        services,
        tool: 'browser_resize',
        execution: { signal, context },
        needsBrowser: true,
        run: async (page) => {
          await page.resize({ width: input.width, height: input.height, signal });

          return page.location();
        },
      });

      return describeAction({
        done: `The page area is now ${input.width} by ${input.height} pixels.`,
        location,
      });
    },
  });
}

/** `browser_close`: ends the browser, and with it every cookie and everything it stored. */
function createCloseTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_close',
    description: BROWSER_PROMPTS.close,
    inputSchema: z.strictObject({}),
    execute: async () => {
      const wasOpen = services.sessions.isRunning();

      await services.sessions.close();

      return wasOpen ? 'The browser is closed.' : 'No browser was open.';
    },
  });
}

/** The tools that act on the open page and close it. */
export function createBrowserActTools(services: BrowserToolsServices) {
  return [
    createScreenshotTool(services),
    createClickTool(services),
    createTypeTool(services),
    createResizeTool(services),
    createCloseTool(services),
  ];
}
