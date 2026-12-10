import { z } from 'zod';
import { requireTaskSession } from '@sheavly/core/tool/tool-session.helper';
import { defineTool } from '@sheavly/core/tool/tool.utils';
import { escapeTags, fenceDashes } from '@sheavly/core/text/text.utils';
import { sessionIdSchema } from '@sheavly/protocol/session/session.validator';
import {
  DEFAULT_SEARCH_LIMIT,
  MAX_CURSOR_CHARS,
  MAX_ENTRY_CHARS,
  MAX_QUERY_CHARS,
  MAX_SEARCH_LIMIT,
} from './history.constants.js';
import { readHistoryEntry, searchHistory } from './history.helper.js';
import {
  readHistoryEntryPrompts,
  retrievedHeader,
  searchHistoryPrompts,
  searchMore,
} from './history.prompt.js';
import type { HistoryToolOptions } from './history.types.js';
import { decodeCursor, encodeCursor, entryPartNote } from './history.utils.js';

function createSearchHistoryTool(options: HistoryToolOptions) {
  return defineTool({
    name: 'search_history',
    description: searchHistoryPrompts.description,
    inputSchema: z.object({
      query: z.string().min(1).max(MAX_QUERY_CHARS).describe(searchHistoryPrompts.query),
      session: sessionIdSchema.optional().describe(searchHistoryPrompts.session),
      limit: z
        .number()
        .int()
        .min(1)
        .max(MAX_SEARCH_LIMIT)
        .optional()
        .describe(searchHistoryPrompts.limit),
      from: z.number().int().nonnegative().optional().describe(searchHistoryPrompts.from),
      to: z.number().int().nonnegative().optional().describe(searchHistoryPrompts.to),
      cursor: z.string().max(MAX_CURSOR_CHARS).optional().describe(searchHistoryPrompts.cursor),
    }),
    execute: async ({ input, signal, context }) => {
      const { hits, scanned, next } = await searchHistory({
        options,
        caller: requireTaskSession({ context, tool: 'search_history' }),
        query: input.query,
        session: input.session,
        span: { from: input.from, to: input.to },
        limit: input.limit ?? DEFAULT_SEARCH_LIMIT,
        cursor: input.cursor === undefined ? undefined : decodeCursor(input.cursor),
        signal,
      });
      const more = next ? searchMore({ cursor: encodeCursor(next), scanned }) : '';

      if (hits.length === 0) {
        return next
          ? `No match in the ${String(scanned)} entries examined so far.${more}`
          : 'No recorded entry matches.';
      }

      const lines = hits.map(
        (hit) =>
          `- session ${hit.session}, entry ${String(hit.seq)} (${hit.role}) at character ${String(hit.at)}: ${hit.excerpt}`,
      );

      return `${retrievedHeader(hits.length)}\n${lines.join('\n')}${more}`;
    },
  });
}

function createReadHistoryEntryTool(options: HistoryToolOptions) {
  return defineTool({
    name: 'read_history_entry',
    description: readHistoryEntryPrompts.description,
    inputSchema: z.object({
      session: sessionIdSchema.describe(readHistoryEntryPrompts.session),
      seq: z.number().int().nonnegative().describe(readHistoryEntryPrompts.seq),
      offset: z.number().int().nonnegative().optional().describe(readHistoryEntryPrompts.offset),
    }),
    execute: async ({ input, signal, context }) => {
      const { offset = 0, ...where } = input;
      const caller = requireTaskSession({ context, tool: 'read_history_entry' });
      const entry = await readHistoryEntry({ options, caller, ...where, signal });
      const shown = escapeTags(entry.text.slice(offset, offset + MAX_ENTRY_CHARS));
      const fence = fenceDashes(shown);
      const note = entryPartNote({
        offset,
        length: MAX_ENTRY_CHARS,
        total: entry.text.length,
      });

      return `${retrievedHeader(1)}\nsession ${input.session}, entry ${String(input.seq)} (${entry.role})\n${fence} entry ${fence}\n${shown}\n${fence} end of entry ${fence}${note}`;
    },
  });
}

/**
 * `search_history` and `read_history_entry`: the agent's way back to the original entries a
 * summary replaced, across its own session and the sub-agents under it. Results are bounded,
 * paginated and carry their session and entry number; what they hold is recorded data, and is
 * framed as such.
 */
export function createHistoryTools(options: HistoryToolOptions) {
  return [createSearchHistoryTool(options), createReadHistoryEntryTool(options)];
}
