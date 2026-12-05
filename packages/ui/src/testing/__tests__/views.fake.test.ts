import { describe, expect, it } from 'vitest';
import { viewText } from '@sheavly/protocol/view/view-text.utils';
import { ui } from '../../builders/builders.utils.js';
import { InvalidViewError } from '../../simulation/simulation.errors.js';
import { normaliseView } from '../../normalise/normalise.utils.js';
import { normalisedViewOrThrow, renderText, validateView } from '../views.fake.js';

const run = (failed: number) =>
  ui.stack(
    ui.section(
      { title: 'Tests' },
      ui.progress({ id: 'bar', value: { done: 5, total: 10 }, label: 'tests', state: 'running' }),
      failed > 0 && ui.button({ id: 'rerun', label: 'Rerun failed', action: 'rerun-failed' }),
    ),
  );

describe('validateView', () => {
  it('is empty for a view the host accepts', () => {
    expect(validateView(run(1))).toEqual([]);
    expect(validateView(ui.stack(ui.log({ lines: [{ text: '\u001b[31mx' }] })))).toEqual([]);
  });

  it('is the issues of normaliseView, so a test fails where the host does', () => {
    const view = ui.stack(ui.log({ lines: Array.from({ length: 501 }, () => ({ text: 'x' })) }));
    const result = normaliseView(view);

    expect(validateView(view)).toEqual([{ path: 'root.children.0', code: 'too_big' }]);
    expect(result).toEqual({ ok: false, issues: validateView(view) });
  });

  it('refuses hostile input with issues instead of throwing', () => {
    for (const value of [null, 5, 'x', { type: 'nope' }, [], undefined]) {
      expect(validateView(value).length).toBeGreaterThan(0);
    }
  });
});

describe('renderText', () => {
  it('is the canonical text of the normalised view', () => {
    expect(renderText(run(1))).toBe(
      ['## Tests', '  [####----] 50% tests (running)', '  [Rerun failed]'].join('\n'),
    );
    expect(renderText(run(0))).toBe(['## Tests', '  [####----] 50% tests (running)'].join('\n'));
  });

  it('equals viewText of what normaliseView returns', () => {
    const view = ui.stack(
      ui.log({
        title: 'out',
        lines: [{ text: '\u001b[31mred\u001b[0m' }, { text: 'a\u202eb' }],
        ansi: 'sgr',
      }),
      ui.text({ content: 'hi' }),
    );
    const result = normaliseView(view);

    expect(result.ok && renderText(view) === viewText(result.view)).toBe(true);
    expect(renderText(view)).toBe(['out', 'red', 'ab', 'hi'].join('\n'));
  });

  it('writes no escape sequence for a raw log line', () => {
    expect(renderText(ui.stack(ui.log({ lines: [{ text: 'a\u001b]0;x\u0007b' }] })))).toBe('ab');
  });

  it('throws InvalidViewError with the issues for a view the host would refuse', () => {
    const view = ui.stack(ui.divider({ id: 'a' }), ui.divider({ id: 'a' }));

    expect(() => renderText(view)).toThrow(InvalidViewError);
    expect(() => renderText(view)).toThrow('duplicate_id at root.children.1');
  });
});

describe('normalisedViewOrThrow', () => {
  it('returns the wire view, or throws with the issues', () => {
    expect(normalisedViewOrThrow(run(0))).toEqual(run(0));
    expect(() => normalisedViewOrThrow(null)).toThrow(InvalidViewError);
  });
});
