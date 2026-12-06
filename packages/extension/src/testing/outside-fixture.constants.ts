/**
 * What a third party writes to show a view: `context.ui` and the builders of `@sheavly/ui`,
 * imported through package specifiers only. Its tool puts, patches and closes a view, and says
 * what the host refused as the failure and the codes of the issues.
 */
export const VIEW_FIXTURE_SOURCE = `import { defineTool } from '@sheavly/core/tool/tool.utils';
import { ExtensionUiError } from '@sheavly/extension/errors/ui.errors';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { z } from 'zod';

const manifest = readManifest(new URL('../sheavly.json', import.meta.url));

const bar = (done: number) =>
  ui.progress({ id: 'bar', value: { done, total: 4 }, state: done === 4 ? 'done' : 'running' });

export const outsideExtension = defineExtension({
  manifest,
  activate: ({ ui: context }) => ({
    tools: [
      defineTool({
        name: 'show_board',
        description: 'Shows a progress board and updates it.',
        inputSchema: z.object({ kind: z.string() }),
        execute: async ({ input }) => {
          try {
            const handle = context.put({
              key: 'board',
              kind: input.kind,
              surface: 'panel',
              title: 'Board',
              view: ui.stack({ id: 'root' }, bar(1), ui.log({ id: 'out', lines: [] })),
            });

            handle.replace('bar', bar(4));
            handle.append('out', [{ text: '\\u001b[32mdone\\u001b[0m' }]);
            handle.close();

            return 'shown';
          } catch (caughtError) {
            if (!(caughtError instanceof ExtensionUiError)) throw caughtError;

            return caughtError.failure + ': ' + caughtError.issues.map(({ code }) => code).join();
          }
        },
      }),
    ],
  }),
});
`;
