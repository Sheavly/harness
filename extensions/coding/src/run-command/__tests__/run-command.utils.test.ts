import { describe, expect, it } from 'vitest';
import { MAX_EXIT_CODE } from '@sheavly/protocol/tool-outcome/tool-outcome.constants';
import { readToolOutcome } from '@sheavly/protocol/tool-outcome/tool-outcome.utils';
import { commandOutcome, formatResult, safeSteps } from '../run-command.utils.js';
import type { ScriptParams } from '@sheavly/process/process/process.types';

const ended = (exitCode: number | null) => ({ exitCode, output: 'x', timedOut: false });

describe('commandOutcome', () => {
  it.each([0, 1, 255, MAX_EXIT_CODE])(
    'reports exit code %i, which the schema reads back',
    (code) => {
      const outcome = commandOutcome({ result: ended(code), outputRef: undefined });

      expect(outcome).toEqual({ kind: 'tool_outcome', status: 'exited', exitCode: code });
      expect(readToolOutcome([outcome])).toEqual(outcome);
    },
  );

  it.each([
    ['NaN', Number.NaN],
    ['a float', 1.5],
    ['negative', -1],
    ['past the bound', MAX_EXIT_CODE + 1],
    ['infinite', Number.POSITIVE_INFINITY],
  ])(
    'reports no exit code for an exit code that is %s, and the text stays as it was',
    (_n, code) => {
      const result = ended(code);
      const outcome = commandOutcome({ result, outputRef: undefined });

      expect(outcome).toEqual({ kind: 'tool_outcome', status: 'no_exit_code' });
      expect(readToolOutcome([outcome])).toEqual(outcome);
      expect(formatResult({ command: 'c', result })).toBe(`$ c\n[exit code ${code}]\nx`);
    },
  );
});

describe('command arguments after approval', () => {
  it('does not change grep paths, filters or unknown options and preserves connectors', () => {
    const steps: ScriptParams['steps'] = [
      { argv: ['grep', '-rn', 'A', '.env'], joinedBy: '|' },
      { argv: ['head', '-n', '3'], joinedBy: '&&' },
      { argv: ['grep', '--any-option', 'B', '..'] },
    ];

    expect(safeSteps(steps)).toEqual(steps);
  });

  it('retains Git driver protections without filtering user file operands', () => {
    expect(safeSteps([{ argv: ['git', 'diff', '--', '.env'] }])).toEqual([
      { argv: ['git', 'diff', '--no-ext-diff', '--no-textconv', '--', '.env'] },
    ]);
  });
});
