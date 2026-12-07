import { describe, expect, it } from 'vitest';
import { agentEventSchema } from '../../event/event.validator.js';
import { MAX_EXIT_CODE, TOOL_OUTCOME_KIND } from '../tool-outcome.constants.js';
import { readToolOutcome } from '../tool-outcome.utils.js';
import { toolOutcomeArtifactSchema } from '../tool-outcome.validator.js';

const REF = '3f2b8a52-5c0e-4a0e-9a53-8f7f4b1c2d3e';
const KIND = TOOL_OUTCOME_KIND;
const EXITED = { kind: KIND, status: 'exited', exitCode: 9 };

function valid(value: unknown): boolean {
  return toolOutcomeArtifactSchema.safeParse(value).success;
}

describe('toolOutcomeArtifactSchema', () => {
  it.each([
    { kind: KIND, status: 'exited', exitCode: 0 },
    { kind: KIND, status: 'exited', exitCode: 255, outputRef: REF },
    { kind: KIND, status: 'exited', exitCode: MAX_EXIT_CODE },
    { kind: KIND, status: 'timed_out' },
    { kind: KIND, status: 'timed_out', outputRef: REF },
    { kind: KIND, status: 'no_exit_code' },
  ])('accepts %j', (outcome) => {
    expect(toolOutcomeArtifactSchema.parse(outcome)).toEqual(outcome);
  });

  it.each([
    ['a negative exit code', { ...EXITED, exitCode: -1 }],
    ['a fractional exit code', { ...EXITED, exitCode: 1.5 }],
    ['a huge exit code', { ...EXITED, exitCode: 2 ** 53 }],
    ['an exit code past the platform maximum', { ...EXITED, exitCode: MAX_EXIT_CODE + 1 }],
    ['an infinite exit code', { ...EXITED, exitCode: Infinity }],
    ['a string exit code', { ...EXITED, exitCode: '9' }],
    ['a null exit code', { ...EXITED, exitCode: null }],
    ['a missing exit code', { kind: KIND, status: 'exited' }],
    ['an exit code on a timeout', { kind: KIND, status: 'timed_out', exitCode: 1 }],
    ['an exit code on a no-code ending', { kind: KIND, status: 'no_exit_code', exitCode: 1 }],
    ['an unknown status', { kind: KIND, status: 'killed' }],
    ['a missing status', { kind: KIND }],
    ['another kind', { ...EXITED, kind: 'file_change' }],
    ['a missing kind', { status: 'exited', exitCode: 0 }],
    ['a reference that is not a UUID', { ...EXITED, outputRef: '../etc/passwd' }],
    ['an uppercase reference', { ...EXITED, outputRef: REF.toUpperCase() }],
    ['a reference with a suffix', { ...EXITED, outputRef: `${REF} ` }],
    ['a reference of the wrong type', { ...EXITED, outputRef: 7 }],
    ['an extra field', { ...EXITED, extra: true }],
    ['a string', 'exit 9'],
    ['null', null],
  ])('rejects %s', (_name, value) => {
    expect(valid(value)).toBe(false);
  });
});

describe('readToolOutcome', () => {
  it('returns the outcome among other artifacts', () => {
    const artifacts = [{ kind: 'file_change', path: 'a' }, EXITED];

    expect(readToolOutcome(artifacts)).toEqual(EXITED);
  });

  it('takes the first valid outcome and ignores one with a bad body before it', () => {
    const second = { kind: KIND, status: 'timed_out' };
    const bad = { kind: KIND, status: 'exited', exitCode: -3 };

    expect(readToolOutcome([bad, EXITED, second])).toEqual(EXITED);
  });

  it.each([undefined, null, 'x', 4, {}, { 0: EXITED, length: 1 }, new Set([EXITED])])(
    'returns undefined when the artifacts are %j',
    (artifacts) => {
      expect(readToolOutcome(artifacts)).toBeUndefined();
    },
  );

  it('returns undefined for an empty list, nulls, wrong kinds and a bad body', () => {
    expect(readToolOutcome([])).toBeUndefined();
    expect(readToolOutcome([null, undefined, 3, 'x', [], { kind: 'other' }])).toBeUndefined();
    expect(readToolOutcome([{ kind: KIND, status: 'exited', exitCode: '9' }])).toBeUndefined();
  });

  it('skips odd plain data (a cycle, no prototype, a huge string, a sparse list) and keeps looking', () => {
    const cycle: Record<string, unknown> = { kind: KIND, status: 'exited' };
    const bare = Object.assign(Object.create(null) as object, { kind: KIND, status: 'timed_out' });
    const sparse: unknown[] = new Array<unknown>(3);

    sparse[2] = EXITED;
    cycle.exitCode = cycle;

    expect(readToolOutcome([cycle, 'x'.repeat(1_000_000), EXITED])).toEqual(EXITED);
    expect(readToolOutcome([bare])).toEqual({ kind: KIND, status: 'timed_out' });
    expect(readToolOutcome(sparse)).toEqual(EXITED);
  });
});

describe('a tool_result event carrying outcomes', () => {
  it('still validates with other kinds beside the outcome, and keeps both', () => {
    const artifacts = [
      { kind: 'table', rows: [[1]] },
      { ...EXITED, outputRef: REF },
    ];
    const event = agentEventSchema.parse({
      seq: 0,
      type: 'tool_result',
      call: { id: 'call-1', name: 'run_command', input: {} },
      description: 'running',
      message: { role: 'tool', toolCallId: 'call-1', content: 'ok', isError: false },
      durationMs: 1,
      artifacts,
    });

    expect(event).toMatchObject({ artifacts });
    expect(readToolOutcome('artifacts' in event ? event.artifacts : undefined)).toEqual(
      artifacts[1],
    );
  });
});
