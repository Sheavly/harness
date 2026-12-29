import { describe, expect, it } from 'vitest';
import type { ViewIssue } from '@sheavly/protocol/view/view.types';
import { ui } from '../../builders/builders.utils.js';
import { MAX_AUTHORED_BYTES } from '../normalise.constants.js';
import type { NormaliseResult, NormaliseRule } from '../normalise.types.js';
import { normalisationRules, normaliseView, normaliseWithRules } from '../normalise.utils.js';

function issuesOf(result: NormaliseResult): ViewIssue[] {
  if (result.ok) throw new Error('expected a refusal');

  return result.issues;
}

/** Hostile input comes from JSON.parse: the same data, as a host receives it. */
const parsed = (value: unknown): unknown => JSON.parse(JSON.stringify(value));

function deepStack(depth: number): unknown {
  let node: unknown = { type: 'divider' };

  for (let level = 0; level < depth; level += 1) node = { type: 'stack', children: [node] };

  return node;
}

describe('normaliseView: the result', () => {
  it('is the view for a view that is already wire, equal to what went in', () => {
    const view = ui.stack(
      ui.section({ title: 'T' }, ui.text({ content: 'x' })),
      ui.button({ id: 'b', label: 'B', action: 'go' }),
    );
    const result = normaliseView(view);

    expect(result).toEqual({ ok: true, view });
  });

  it('turns raw logs at any depth of containers into wire logs', () => {
    const view = ui.stack(
      ui.section({ title: 'T' }, ui.list(ui.log({ lines: [{ text: `\u001b[2Jx` }] }))),
    );
    const result = normaliseView(view);

    expect(result).toEqual({
      ok: true,
      view: {
        type: 'stack',
        children: [
          {
            type: 'section',
            title: 'T',
            children: [
              { type: 'list', items: [{ type: 'log', lines: [{ text: [{ text: 'x' }] }] }] },
            ],
          },
        ],
      },
    });
  });

  it('shares nothing with the input and leaves the input as it was', () => {
    const view = parsed(
      ui.stack(ui.log({ lines: [{ text: 'a' }], ansi: 'sgr' }), ui.text({ content: 'x' })),
    );
    const before = JSON.stringify(view);
    const result = normaliseView(view);

    expect(JSON.stringify(view)).toBe(before);

    if (!result.ok || result.view.type !== 'stack') throw new Error('expected a stack');

    const [, text] = result.view.children;

    expect(text).toEqual({ type: 'text', content: 'x' });
    expect(result.view.children).not.toBe((view as { children: unknown[] }).children);
    expect(text).not.toBe((view as { children: unknown[] }).children[1]);
  });

  it('is deterministic', () => {
    const view = ui.stack(
      ui.log({ lines: [{ text: `\u001b[31mx\u001b]0;t\u0007` }], ansi: 'sgr' }),
    );

    expect(normaliseView(view)).toEqual(normaliseView(view));
  });
});

describe('normaliseView: the authored input is validated before anything is expanded', () => {
  it('refuses what is not a component, without throwing', () => {
    for (const value of [null, undefined, 'x', 5, true, [], {}, { type: 'text' }]) {
      const issues = issuesOf(normaliseView(value));

      expect(issues.length).toBeGreaterThan(0);
      expect(issues.every(({ path }) => path.startsWith('root'))).toBe(true);
    }
  });

  it('refuses a view over the authoring size, as too_big at the root', () => {
    const view = ui.stack(ui.text({ content: 'x'.repeat(MAX_AUTHORED_BYTES) }));

    expect(issuesOf(normaliseView(view))).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('refuses a tree nested far deeper than any stack allows, on every Node', () => {
    const issues = issuesOf(normaliseView(deepStack(100_000)));

    expect(issues).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('refuses a tree over the depth bound, naming where it is too deep', () => {
    const issues = issuesOf(normaliseView(deepStack(12)));

    expect(issues[0]?.code).toBe('too_deep');
    expect(issues[0]?.path.startsWith('root.children.0')).toBe(true);
  });

  it('refuses a cyclic value', () => {
    const cyclic: { type: 'stack'; children: unknown[] } = { type: 'stack', children: [] };

    cyclic.children.push(cyclic);

    expect(issuesOf(normaliseView(cyclic))).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('refuses too many components, and a duplicate id, and an unknown component', () => {
    const many = ui.stack(
      ...Array.from({ length: 100 }, () =>
        ui.stack(...Array.from({ length: 6 }, () => ui.divider())),
      ),
    );

    expect(issuesOf(normaliseView(many))[0]?.code).toBe('too_many_components');
    expect(
      issuesOf(normaliseView(ui.stack(ui.divider({ id: 'a' }), ui.divider({ id: 'a' })))),
    ).toEqual([{ path: 'root.children.1', code: 'duplicate_id' }]);
    expect(
      issuesOf(
        normaliseView(
          parsed({ type: 'stack', children: [{ type: 'diff', change: { unified: '' } }] }),
        ),
      ),
    ).toEqual([{ path: 'root.children.0', code: 'unknown_component' }]);
  });

  it('refuses a `__proto__` key anywhere, as JSON.parse can make one', () => {
    const view: unknown = JSON.parse(
      '{"type":"stack","children":[{"type":"divider","__proto__":{"x":1}}]}',
    );

    expect(issuesOf(normaliseView(view))).toEqual([
      { path: 'root.children.0', code: 'invalid_type' },
    ]);
  });

  it('refuses a raw log line that is not one, naming the line and the property', () => {
    const log = (lines: unknown[]) => parsed({ type: 'stack', children: [{ type: 'log', lines }] });

    expect(issuesOf(normaliseView(log([{ text: 'a' }, { text: 5 }])))).toEqual([
      { path: 'root.children.0.lines.1.text', code: 'invalid_type' },
    ]);
    expect(issuesOf(normaliseView(log([{ text: 'x'.repeat(4001) }])))).toEqual([
      { path: 'root.children.0.lines.0.text', code: 'too_big' },
    ]);
    expect(issuesOf(normaliseView(log([{ text: 'a', tone: 'pink' }])))[0]?.path).toBe(
      'root.children.0.lines.0.tone',
    );
    expect(issuesOf(normaliseView(log([{ text: 'a', extra: 1 }])))[0]?.path).toBe(
      'root.children.0.lines.0',
    );
    expect(issuesOf(normaliseView(log(['plain string'])))[0]?.path).toBe('root.children.0.lines.0');
  });

  it('refuses an `ansi` that is neither strip nor sgr', () => {
    const view = parsed({ type: 'stack', children: [{ type: 'log', lines: [], ansi: 'all' }] });

    expect(issuesOf(normaliseView(view))).toEqual([
      { path: 'root.children.0.ansi', code: 'invalid_type' },
    ]);
  });

  it('never puts a value of the input in an issue', () => {
    const view = parsed({
      type: 'stack',
      children: [
        { type: 'log', lines: [{ text: 'SECRET-LINE', tone: 'SECRET-TONE' }] },
        { type: 'text', content: 5, id: 'SECRET ID' },
      ],
    });

    expect(JSON.stringify(issuesOf(normaliseView(view)))).not.toContain('SECRET');
  });
});

describe('normaliseView: the result is checked against the wire, and issues are at the authored component', () => {
  it('reports a log of too many lines at the log, not inside its lines', () => {
    const lines = Array.from({ length: 501 }, (_, i) => ({ text: `l${String(i)}` }));
    const view = ui.stack(ui.divider(), ui.log({ lines }));

    expect(issuesOf(normaliseView(view))).toEqual([{ path: 'root.children.1', code: 'too_big' }]);
  });

  it('reports a view that is too big only after normalising, at the root', () => {
    const lines = Array.from({ length: 20 }, () => ({ text: 'y'.repeat(4000) }));
    const view = ui.stack(ui.log({ lines }));

    expect(JSON.stringify(view).length).toBeLessThan(MAX_AUTHORED_BYTES);
    expect(issuesOf(normaliseView(view))).toEqual([{ path: 'root', code: 'too_big' }]);
  });

  it('reports a wire issue in a rewritten log at the log', () => {
    const view = ui.stack(ui.log({ lines: [{ text: 'a' }], title: 'x'.repeat(4001) }));

    expect(issuesOf(normaliseView(view))).toEqual([{ path: 'root.children.0', code: 'too_big' }]);
  });

  it('keeps the exact path of an issue in a component no rule rewrote', () => {
    const view = ui.stack(ui.divider(), ui.text({ content: 'x'.repeat(4001) }));

    expect(issuesOf(normaliseView(view))).toEqual([
      { path: 'root.children.1.content', code: 'too_big' },
    ]);
  });

  it('reports each issue once even when many fall inside one rewritten component', () => {
    const lines = Array.from({ length: 600 }, () => ({ text: 'a' }));
    const view = ui.stack(ui.log({ lines, title: 'x'.repeat(4001) }));
    const issues = issuesOf(normaliseView(view));

    expect(issues).toEqual([{ path: 'root.children.0', code: 'too_big' }]);
  });
});

describe('the rules', () => {
  /** A rule of the kind #690 adds: one component that becomes many, standing where it stood. */
  const expandRule: NormaliseRule = {
    name: 'expand',
    applies: (node) => node.type === 'text' && node.content === 'EXPAND',
    rewrite: () => ({
      ok: true,
      node: { type: 'stack', children: Array.from({ length: 600 }, () => ({ type: 'divider' })) },
    }),
  };

  it('start with the markdown rule, then the log rule', () => {
    expect(normalisationRules().map(({ name }) => name)).toEqual(['markdown', 'log-lines']);
  });

  it('may expand a component, and an issue found in the expansion is at the authored component', () => {
    const view = ui.stack(ui.divider(), ui.stack(ui.text({ content: 'EXPAND' })));
    const result = normaliseWithRules({ authored: view, rules: [expandRule] });

    expect(issuesOf(result)).toEqual([
      { path: 'root.children.1.children.0', code: 'too_many_components' },
    ]);
  });

  it('run in order, each on the result of the one before', () => {
    const seen: string[] = [];
    const record = (name: string): NormaliseRule => ({
      name,
      applies: (node) => node.type === 'divider',
      rewrite: (node) => {
        seen.push(name);

        return {
          ok: true,
          node: { ...node, alt: `${typeof node.alt === 'string' ? node.alt : ''}${name}` },
        };
      },
    });
    const result = normaliseWithRules({
      authored: ui.divider(),
      rules: [record('a'), record('b')],
    });

    expect(seen).toEqual(['a', 'b']);
    expect(result).toEqual({ ok: true, view: { type: 'divider', alt: 'ab' } });
  });

  it('may refuse a component, with a path inside it', () => {
    const refuse: NormaliseRule = {
      name: 'refuse',
      applies: (node) => node.type === 'divider',
      rewrite: () => ({
        ok: false,
        issues: [
          { path: '', code: 'invalid_type' },
          { path: 'alt', code: 'too_big' },
        ],
      }),
    };

    expect(
      issuesOf(normaliseWithRules({ authored: ui.stack(ui.divider()), rules: [refuse] })),
    ).toEqual([
      { path: 'root.children.0', code: 'invalid_type' },
      { path: 'root.children.0.alt', code: 'too_big' },
    ]);
  });
});
