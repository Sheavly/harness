import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ts from 'typescript';
import { afterEach } from 'vitest';

/** The repository root, where the packages a consumer may import are installed. */
const ROOT = path.resolve(import.meta.dirname, '../../../..');

/** What an author of views depends on: nothing else is linked into the consumer. */
const PUBLIC = ['@sheavly/ui', '@sheavly/protocol', 'zod'];

/** What a third party writes: package specifiers only, the public API end to end. */
const CONSUMER_SOURCE = `import { z } from 'zod';
import { ui } from '@sheavly/ui/builders/builders.utils';
import { invocationOf } from '@sheavly/ui/invocation/invocation.validator';
import { normaliseView } from '@sheavly/ui/normalise/normalise.utils';
import { simulate } from '@sheavly/ui/testing/simulate.fake';
import { renderText, validateView } from '@sheavly/ui/testing/views.fake';

const request = invocationOf({ payload: z.object({ scope: z.enum(['failed', 'all']) }) });

export function scenario(failed: number) {
  const view = ui.stack(
    ui.section(
      { title: 'Tests' },
      ui.progress({ id: 'bar', value: { done: 5, total: 10 }, label: 'tests', state: 'running' }),
      ui.log({ lines: [{ text: '\\u001b[31m1 failed\\u001b[0m\\u001b]0;pwned\\u0007' }], ansi: 'sgr' }),
      failed > 0 &&
        ui.button({
          id: 'rerun',
          label: 'Rerun failed',
          action: { name: 'rerun-failed', payload: { scope: 'failed' } },
        }),
    ),
  );
  const invocation = simulate({ root: view, key: 'run' }).click('rerun');

  return {
    issues: validateView(view),
    normalised: normaliseView(view),
    text: renderText(view),
    invocation,
    request: request.safeParse(invocation),
  };
}
`;

/** Makes `<dir>/node_modules/<name>` a link to the workspace package of that name. */
async function linkPublicPackage(params: { dir: string; name: string }): Promise<void> {
  const { dir, name } = params;
  const link = path.join(dir, 'node_modules', name);
  const target = await realpath(path.join(ROOT, 'node_modules', name));

  await mkdir(path.dirname(link), { recursive: true });
  await symlink(target, link, 'dir');
}

/**
 * Throwaway directories outside every package, each holding one TypeScript file (`source`, a view
 * author's by default) and a `node_modules` that links only the public packages, so what their
 * `exports` expose decides what the file can import. They are removed after each test.
 */
export function useOutsideConsumers() {
  const directories: string[] = [];

  afterEach(async () => {
    for (const directory of directories.splice(0)) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  return async (source: string = CONSUMER_SOURCE) => {
    const dir = await mkdtemp(path.join(tmpdir(), 'sheavly-ui-consumer-'));
    const entry = path.join(dir, 'views.helper.ts');

    directories.push(dir);
    await writeFile(path.join(dir, 'package.json'), '{"type":"module"}');
    await writeFile(entry, source);
    await Promise.all(PUBLIC.map((name) => linkPublicPackage({ dir, name })));

    return { dir, entry, source };
  };
}

/**
 * What the TypeScript compiler reports for the consumer under the repo's own compiler options
 * (`nodenext`, the `@sheavly/source` condition, every strict flag), one line each. An empty list
 * means every import resolved through an `exports` map and everything type-checks.
 */
export function typeCheckOutside(consumer: { entry: string }): string[] {
  const host = {
    getCurrentDirectory: () => ROOT,
    getCanonicalFileName: (file: string) => file,
    getNewLine: () => '\n',
  };
  const config = ts.getParsedCommandLineOfConfigFile(
    path.join(ROOT, 'tsconfig.base.json'),
    { noEmit: true, typeRoots: [path.join(ROOT, 'node_modules', '@types')] },
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.formatDiagnostic(diagnostic, host));
      },
    },
  );

  if (config === undefined) throw new Error('tsconfig.base.json could not be read');

  const program = ts.createProgram({ rootNames: [consumer.entry], options: config.options });

  return ts
    .getPreEmitDiagnostics(program)
    .map((diagnostic) => ts.formatDiagnostic(diagnostic, host));
}

/** Every module specifier `source` imports (static, type-only, dynamic and `require`). */
export function importSpecifiers(source: string): string[] {
  return ts.preProcessFile(source, true, true).importedFiles.map(({ fileName }) => fileName);
}
