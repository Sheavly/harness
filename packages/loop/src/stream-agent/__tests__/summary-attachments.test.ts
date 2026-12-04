import { describe, expect, it } from 'vitest';
import { ingestAttachment } from '@sheavly/core/attachment/ingest.helper';
import type { HistoryMessage } from '@sheavly/protocol/history/history.types';
import type { Message } from '@sheavly/protocol/message/message.types';
import { summarySectionIdSchema } from '@sheavly/protocol/message/message.validator';
import type { Summarizer } from '@sheavly/core/summary/summary.types';
import { answer } from '../../testing/summary-run.constants.js';
import { history, probe, recording, toolTurn } from '../../testing/summary-run.fake.js';
import { PNG_BASE64, pngFile } from '../../testing/attachments.constants.js';
import { csvFile, runAttachments } from '../../testing/attachments.fake.js';
import { runSession } from '../stream-agent.helper.js';

describe('summarizing a history that holds attachments', () => {
  it('gives the summarizer references only, never a file’s bytes or its text', async () => {
    const run = runAttachments();
    const keep = (input: Parameters<typeof ingestAttachment>[0]['input']) =>
      ingestAttachment({ types: run.types, store: run.store, input });
    const image = await keep(pngFile);
    const sheet = await keep(csvFile('secret,figures\n1,2', 'figures.csv'));
    const [, ...rest] = history();
    const opening: HistoryMessage = {
      role: 'user',
      content: 'x'.repeat(400),
      at: 1,
      attachments: [image, sheet],
    };
    const seen: (readonly Message[])[] = [];
    const summarizer: Summarizer = {
      name: 'spy',
      summarize: async ({ messages }) => {
        seen.push(messages);

        return {
          sections: [{ id: summarySectionIdSchema.parse('goal'), title: 'Goal', body: 'ok' }],
        };
      },
    };
    const { provider } = recording([toolTurn(95_000), answer]);
    const { messages } = await runSession({
      provider,
      tools: [probe],
      messages: [opening, ...rest],
      summary: { summarizer, policy: { keepTokens: 150, minFreeTokens: 100, freeShare: 0.1 } },
      attachments: run,
    });
    const span = JSON.stringify(seen[0]);

    expect(messages.some((message) => message.role === 'summary')).toBe(true);
    expect(span).toContain(image?.attachment);
    expect(span).toContain(sheet?.attachment);
    expect(span).not.toContain(PNG_BASE64);
    expect(span).not.toContain('secret,figures');
  });
});
