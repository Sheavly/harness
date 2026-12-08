import { describe, expect, it } from 'vitest';
import { failuresText } from '../../failures/failures-text.utils.js';
import { stepOutputsText } from '../../outputs/step-output-text.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { itemRenderer } from '../../testing/item-renderer.fake.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import { createChatLook } from '../chat-look.utils.js';
import { logLook } from '../log-look.utils.js';

const { toolDone } = itemFeed;
const REF = '6cdeef68-50d4-4713-b5bd-eca08d90d735';
const OTHER = '11111111-2222-4333-8444-555555555555';
const referenceLine = (id: string) => `Full output: output_ref=${id} (126 bytes stored, complete)`;
const kind = 'tool_outcome';
const exited = (exitCode: number, outputRef?: string) => ({
  kind,
  status: 'exited',
  exitCode,
  ...(outputRef && { outputRef }),
});

/** A `run_command` item, with the text the model reads and the artifacts its result carried. */
function command(content: string, artifacts?: object[], n = 1) {
  return {
    n,
    callId: `c${n}`,
    description: 'Run',
    result: { content, ...(artifacts && { artifacts }) },
  };
}

const setup = () => itemRenderer(createChatLook({ columns: () => 100 }));
const text = (code: number) => `$ c1\n[exit code ${code}]\nboom`;

describe('a command that did not succeed, from its outcome', () => {
  it.each([1, 9, 127, 255])(
    'draws exit %i with the error mark and the words, under what it printed and nothing it repeats',
    (code) => {
      const { hear, out, raw, renderer } = setup();
      const content = text(code);

      hear(toolDone(command(content, [exited(code)])));

      expect(out()).toBe(
        ['⏺ Run  $ c1', `  ⎿ ✗ exit ${code} · ${content.length} chars · 0.3s`, '    boom', ''].join(
          '\n',
        ),
      );
      expect(raw()).toContain(defaultPalette.paint.status.error('✗'));
      // Nothing is cut, so nothing points at a longer version.
      expect(renderer.latestExpandable).toBeUndefined();
    },
  );

  it('draws a timeout as timed out, and a command that ended without a code as that', () => {
    const { hear, out } = setup();

    hear(
      toolDone(command('$ c1\n[timed out]\nx', [{ kind, status: 'timed_out' }])),
      toolDone(command('$ c2\n[exit code unknown]', [{ kind, status: 'no_exit_code' }], 2)),
    );

    expect(out()).toContain('✗ timed out · 18 chars · 0.3s');
    expect(out()).toContain('✗ no exit code · 24 chars · 0.3s');
  });

  it('keeps the check, the preview and no failure for exit 0', () => {
    const { hear, out, renderer } = setup();
    const content = '$ c1\n[exit code 0]\nok';

    hear(toolDone(command(content, [exited(0)])));

    expect(out()).toBe(
      `⏺ Run  $ c1\n  ⎿ ✓ ${content.length} chars · 0.3s\n    $ c1\n    [exit code 0]\n    ok\n`,
    );
    expect(renderer.failures.failures).toHaveLength(0);
    expect(renderer.latestExpandable).toBeUndefined();
  });

  it('draws a result with no outcome as before, the check included', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(command(text(9))));

    expect(out()).toContain(`✓ ${text(9).length} chars · 0.3s`);
    expect(out()).not.toContain('/errors');
    expect(renderer.failures.failures).toHaveLength(0);
  });

  it('believes the outcome, not what the command printed', () => {
    const { hear, out } = setup();

    hear(
      toolDone(command('$ c1\n[exit code 0]\n[exit code 0]', [exited(9)])),
      toolDone(command('$ c2\n[exit code 9]\n[exit code 9]', [exited(0)], 2)),
    );

    expect(out()).toContain('✗ exit 9 · 32 chars');
    expect(out()).toContain('✓ 32 chars');
  });

  it('lists it in /errors with its step, exit first, numbered after other failures', () => {
    const { hear, renderer } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Run',
        result: { content: 'Tool x failed: bad\nmore', isError: true },
      }),
      toolDone(command('$ c2\n[exit code 9]\nboom', [exited(9)], 2)),
    );

    const { failures } = renderer.failures;

    expect(failures.map(({ number }) => number)).toEqual([1, 2]);
    expect(failures[1]).toMatchObject({
      title: 'Run  $ c2',
      summary: 'exit 9',
      moreLines: 1,
    });
    expect(failures[1]?.content.split('\n')).toEqual(['exit 9', 'boom']);

    const list = failuresText({ failures, target: undefined });
    const detail = failuresText({ failures, target: '2' });

    expect(list).toContain('Run  $ c2');
    expect(list).toContain('exit 9');
    expect(detail.split('\n').slice(1, 3)).toEqual(['    exit 9', '    boom']);
  });
});

describe('a command that did not succeed is listed whatever it printed', () => {
  it.each([
    ['nothing', '', ['exit 3'], 0],
    ['one line', 'boom', ['exit 3', 'boom'], 1],
    ['many lines', 'a\nb\nc', ['exit 3', 'a', 'b', 'c'], 3],
  ])('lists a failed command that printed %s, status first', (_name, content, lines, more) => {
    const { hear, out, renderer } = setup();

    hear(toolDone(command(content, [exited(3)])));

    const [failure] = renderer.failures.failures;

    expect(out()).toContain(`✗ exit 3 · ${content.length} chars`);
    expect(out()).not.toContain('/errors');
    expect(renderer.latestExpandable).toBeUndefined();
    expect(failure).toMatchObject({ number: 1, summary: 'exit 3', moreLines: more });
    expect(failure?.content.split('\n')).toEqual(lines);
    expect(failuresText({ failures: renderer.failures.failures, target: '1' })).toContain('exit 3');
  });

  it('lists a timeout and a missing exit code with nothing printed', () => {
    const { hear, renderer } = setup();

    hear(
      toolDone(command('', [{ kind, status: 'timed_out' }])),
      toolDone(command('', [{ kind, status: 'no_exit_code' }], 2)),
    );

    expect(renderer.failures.failures.map(({ content }) => content)).toEqual([
      'timed out',
      'no exit code',
    ]);
  });

  it('numbers three failed commands in the order they failed', () => {
    const { hear, renderer } = setup();

    hear(
      toolDone(command('', [exited(1)])),
      toolDone(command('x', [exited(2)], 2)),
      toolDone(command('', [exited(3)], 3)),
    );

    expect(renderer.failures.failures.map(({ number, summary }) => [number, summary])).toEqual([
      [1, 'exit 1'],
      [2, 'exit 2'],
      [3, 'exit 3'],
    ]);
  });
});

describe('an outcome is trusted as far as the tool that returned it', () => {
  it('is used from any tool, and the first valid one wins', () => {
    const { hear, out } = setup();

    hear(
      toolDone({
        n: 1,
        callId: 'c1',
        description: 'Read',
        result: { content: 'abc', artifacts: [exited(1)] },
      }),
      toolDone(command('x', [exited(0), exited(5)], 2)),
    );

    expect(out()).toContain('✗ exit 1 · 3 chars');
    expect(out()).toContain('✓ 1 chars');
  });

  it.each([
    ['NaN', Number.NaN],
    ['a float', 1.5],
    ['negative', -1],
    ['too large', 4294967296],
  ])('ignores an outcome whose exit code is %s, drawing the check', (_name, code) => {
    const { hear, out, renderer } = setup();

    hear(toolDone(command(text(1), [exited(code)])));

    expect(out()).toContain(`✓ ${text(1).length} chars`);
    expect(renderer.failures.failures).toHaveLength(0);
  });

  it('counts the reference line the preview hides in the chars', () => {
    const { hear, out } = setup();
    const content = `$ c1\n[exit code 0]\na\n${referenceLine(REF)}`;

    hear(toolDone(command(content, [exited(0, REF)])));

    expect(out()).toContain(`✓ ${content.length} chars`);
    expect(out()).not.toContain('output_ref');
  });
});

describe('the reference line, by the id the outcome names', () => {
  const printed = 'a\nb';
  const withLine = (id: string) => `$ c1\n[exit code 0]\n${printed}\n${referenceLine(id)}`;

  it('is stripped when the outcome names its id, from the rows and /output', () => {
    const { hear, out, renderer } = setup();

    hear(toolDone(command(withLine(REF), [exited(0, REF)])));

    expect(out()).not.toContain('output_ref');
    expect(out()).toContain('    b\n');
    expect(renderer.outputs.outputs).toHaveLength(0);
  });

  it('is kept when it has another id, which a command could have printed', () => {
    const { hear, out } = setup();

    hear(toolDone(command(withLine(OTHER), [exited(0, REF)])));

    expect(out()).toContain(referenceLine(OTHER));
  });

  it('is kept when the outcome says no reference was written', () => {
    const { hear, out } = setup();

    hear(toolDone(command(withLine(REF), [exited(0)])));

    expect(out()).toContain(referenceLine(REF));
  });

  it('falls back to recognising its text for a result with no outcome', () => {
    const { hear, out } = setup();

    hear(toolDone(command(withLine(OTHER))));

    expect(out()).not.toContain('output_ref');
  });

  it('is stripped from what /errors keeps of a failed command too', () => {
    const { hear, renderer } = setup();

    hear(toolDone(command(withLine(REF).replace('0]', '9]'), [exited(9, REF)])));

    expect(renderer.failures.failures[0]?.content).not.toContain('output_ref');
    expect(stepOutputsText({ outputs: renderer.outputs.outputs, target: '1' })).not.toContain(
      'output_ref',
    );
  });
});

describe('the plain log look', () => {
  it('draws a failed command exactly as it does without an outcome, and keeps no failure', () => {
    const content = text(9);
    const without = itemRenderer(logLook);
    const withOutcome = itemRenderer(logLook);

    without.hear(toolDone(command(content)));
    withOutcome.hear(toolDone(command(content, [exited(9, REF)])));

    expect(withOutcome.out()).toBe(without.out());
    expect(withOutcome.out()).toBe(`\n⏺ Run  $ c1\n    ✓ ${content.length} chars · 0.3s\n`);
    expect(withOutcome.renderer.failures.failures).toHaveLength(0);
  });
});
