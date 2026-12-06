/**
 * A view author's code, written the way a third party writes it: in a throwaway directory
 * outside every package's sources, importing only package specifiers. It is type-checked under
 * the repo's compiler options and run, so a subpath the `exports` do not expose, or a missing
 * export, fails here instead of passing because a relative path happened to work in the monorepo.
 */
import { describe, expect, it } from 'vitest';
import {
  importSpecifiers,
  typeCheckOutside,
  useOutsideConsumers,
} from '../outside-consumer.fake.js';

const ALLOWED_SPECIFIER = /^(@sheavly\/(ui|protocol)\/|zod$)/;

const openConsumer = useOutsideConsumers();

type Scenario = {
  issues: unknown[];
  normalised: { ok: boolean };
  text: string;
  invocation: unknown;
  request: { success: boolean };
};

async function scenarioFor(params: { entry: string; failed: number }): Promise<Scenario> {
  const loaded = (await import(params.entry)) as { scenario: (failed: number) => Scenario };

  return loaded.scenario(params.failed);
}

describe('a view author’s code built from public exports only', () => {
  it('type-checks under the repo compiler options, every import resolved through an exports map', async () => {
    expect(typeCheckOutside(await openConsumer())).toEqual([]);
  });

  it('imports only package specifiers the packages expose: none relative, none into src', async () => {
    const { source } = await openConsumer();
    const specifiers = importSpecifiers(source);

    const refused = specifiers.filter(
      (specifier) =>
        !ALLOWED_SPECIFIER.test(specifier) ||
        specifier.includes('/src/') ||
        specifier.startsWith('.'),
    );

    expect(specifiers.length).toBeGreaterThan(5);
    expect(refused).toEqual([]);
  });

  it('builds a view, normalises it, renders its text and simulates a click', async () => {
    const { entry } = await openConsumer();
    const result = await scenarioFor({ entry, failed: 2 });

    expect(result.issues).toEqual([]);
    expect(result.normalised.ok).toBe(true);
    // The raw log line was normalised: its colour became a tone, and its OSC sequence is gone.
    expect(result.text).toBe(
      ['## Tests', '  [####----] 50% tests (running)', '  1 failed', '  [Rerun failed]'].join('\n'),
    );
    expect(result.invocation).toEqual({
      view: 'run',
      component: 'rerun',
      payload: { scope: 'failed' },
    });
    // The invocation is what an action built with `invocationOf` accepts.
    expect(result.request.success).toBe(true);
  });

  it('has no button when nothing failed, so the click is refused by the simulation', async () => {
    const { entry } = await openConsumer();

    await expect(scenarioFor({ entry, failed: 0 })).rejects.toMatchObject({
      code: 'unknown_component',
    });
  });
});

describe('the outside check catches what a monorepo-internal test would let through', () => {
  const withImport = (line: string) => `${line}\nexport const used = typeof ui;\n`;

  it('reports a deep import of a path the exports map does not expose', async () => {
    const consumer = await openConsumer(
      withImport("import { ui } from '@sheavly/ui/src/builders/builders.utils.js';"),
    );

    expect(typeCheckOutside(consumer).join('\n')).toContain('TS2307');
  });

  it('reports an import of a package that is not a public dependency', async () => {
    const consumer = await openConsumer(
      withImport("import { ui } from '@sheavly/runtime/sessions/session.utils';"),
    );

    expect(typeCheckOutside(consumer).join('\n')).toContain('TS2307');
  });

  it('flags a relative import and a path into src in the specifier scan', () => {
    const specifiers = importSpecifiers(
      "import a from '../../ui/src/x.js';\nimport b from '@sheavly/ui/src/y';",
    );

    expect(specifiers.filter((specifier) => ALLOWED_SPECIFIER.test(specifier))).toEqual([
      '@sheavly/ui/src/y',
    ]);
    expect(specifiers.filter((specifier) => specifier.includes('/src/'))).toHaveLength(2);
  });
});
