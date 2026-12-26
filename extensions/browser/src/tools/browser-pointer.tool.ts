import { z } from 'zod';
import { ToolCallError } from '@sheavly/core/errors/tool.errors';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import type { ScrollTarget } from '../driver/browser-driver.types.js';
import {
  DEFAULT_SCROLL_PIXELS,
  ELEMENT_REF_PATTERN,
  MAX_DRAG_OFFSET,
  MAX_SCROLL_PIXELS,
} from '../driver/driver.constants.js';
import { runBrowserAction } from './browser-action.helper.js';
import { DRAG_CHOICE_MESSAGE, SCROLL_CHOICE_MESSAGE } from './browser-tools.constants.js';
import { BROWSER_PROMPTS, POINTER_DESCRIPTIONS } from './browser-tools.prompt.js';
import type { BrowserToolsServices } from './browser-tools.types.js';
import { describeAction } from './browser-tools.utils.js';

const refSchema = z.string().regex(ELEMENT_REF_PATTERN).describe(BROWSER_PROMPTS.ref);
const offsetSchema = z.number().int().min(-MAX_DRAG_OFFSET).max(MAX_DRAG_OFFSET);

/** `browser_hover`: the pointer over an element, for what shows only on hover. */
function createHoverTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_hover',
    description: POINTER_DESCRIPTIONS.hover,
    inputSchema: z.strictObject({ ref: refSchema }),
    execute: async ({ input, signal, context }) => {
      const location = await runBrowserAction({
        services,
        tool: 'browser_hover',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.hover({ ref: input.ref, signal }),
      });

      return describeAction({ done: 'The pointer is over the element.', location });
    },
  });
}

/** Where a scroll goes: a direction (with pixels, or the default) or an element, not both and not neither. */
function scrollTargetOf(input: {
  direction?: 'up' | 'down' | 'left' | 'right' | undefined;
  pixels?: number | undefined;
  ref?: string | undefined;
}): ScrollTarget {
  const { direction, pixels, ref } = input;

  if (ref !== undefined && direction === undefined && pixels === undefined) {
    return { kind: 'element', ref };
  }

  if (ref === undefined && direction !== undefined) {
    return { kind: 'direction', direction, pixels: pixels ?? DEFAULT_SCROLL_PIXELS };
  }

  throw new ToolCallError({ reason: 'invalid_input', message: SCROLL_CHOICE_MESSAGE });
}

/** `browser_scroll`: a direction and a number of pixels, or an element brought into view. */
function createScrollTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_scroll',
    description: POINTER_DESCRIPTIONS.scroll,
    inputSchema: z.strictObject({
      direction: z
        .enum(['up', 'down', 'left', 'right'])
        .optional()
        .describe(BROWSER_PROMPTS.direction),
      pixels: z
        .number()
        .int()
        .min(1)
        .max(MAX_SCROLL_PIXELS)
        .optional()
        .describe(BROWSER_PROMPTS.pixels),
      ref: refSchema.optional(),
    }),
    execute: async ({ input, signal, context }) => {
      const target = scrollTargetOf(input);
      const location = await runBrowserAction({
        services,
        tool: 'browser_scroll',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.scroll({ target, signal }),
      });

      return describeAction({ done: 'Scrolled.', location });
    },
  });
}

/** `browser_drag`: an element onto another, or by an offset. */
function createDragTool(services: BrowserToolsServices) {
  return defineTool({
    name: 'browser_drag',
    description: POINTER_DESCRIPTIONS.drag,
    inputSchema: z.strictObject({
      ref: refSchema,
      to: refSchema.optional().describe(BROWSER_PROMPTS.dragTo),
      dx: offsetSchema.optional().describe(BROWSER_PROMPTS.dx),
      dy: offsetSchema.optional().describe(BROWSER_PROMPTS.dy),
    }),
    execute: async ({ input, signal, context }) => {
      const byOffset = input.dx !== undefined || input.dy !== undefined;

      if ((input.to === undefined) === !byOffset) {
        throw new ToolCallError({ reason: 'invalid_input', message: DRAG_CHOICE_MESSAGE });
      }

      const to =
        input.to === undefined
          ? { kind: 'offset' as const, dx: input.dx ?? 0, dy: input.dy ?? 0 }
          : { kind: 'element' as const, ref: input.to };
      const location = await runBrowserAction({
        services,
        tool: 'browser_drag',
        execution: { signal, context },
        needsBrowser: true,
        run: (page) => page.drag({ from: input.ref, to, signal }),
      });

      return describeAction({ done: 'Dragged.', location });
    },
  });
}

/** The tools that act with the pointer: hover, scroll and drag. */
export function createBrowserPointerTools(services: BrowserToolsServices) {
  return [createHoverTool(services), createScrollTool(services), createDragTool(services)];
}
