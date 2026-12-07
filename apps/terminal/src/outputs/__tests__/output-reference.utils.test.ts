import { outputReferenceLines } from '@sheavly/core/output/output.utils';
import { outputLogSchema } from '@sheavly/protocol/output/output.validator';
import { describe, expect, it } from 'vitest';
import { withoutOutputReference } from '../output-reference.utils.js';

const strip = (content: string, runsCommand = true) =>
  withoutOutputReference({ content, runsCommand, outcome: undefined });
const REF = '6cdeef68-50d4-4713-b5bd-eca08d90d735';
const STATES = ['capturing', 'complete', 'incomplete'] as const;

/** What core writes under a command's output, for each state of its log. */
function written(params: {
  state: (typeof STATES)[number];
  truncated: boolean;
  reason?: string | undefined;
}): string {
  const log = outputLogSchema.parse({
    ref: REF,
    bytes: 126,
    status: params.state,
    ...(params.reason !== undefined && { reason: params.reason }),
  });

  return outputReferenceLines({ log, shown: params.truncated ? '' : 'x'.repeat(126) }).join('\n');
}

describe('withoutOutputReference', () => {
  it.each(
    STATES.flatMap((state) =>
      [false, true].map((truncated) => ({
        state,
        truncated,
        reason: state === 'incomplete' ? 'the log is full' : undefined,
      })),
    ),
  )('drops what core writes: $state, truncated $truncated', (variant) => {
    const content = `out 1\nout 2\n${written(variant)}`;

    expect(strip(content)).toBe('out 1\nout 2');
  });

  it('drops a reference-only result to nothing and only the last of two reference lines', () => {
    const one = written({ state: 'complete', truncated: false });

    expect(strip(one)).toBe('');
    expect(strip(`${one}\n${one}`)).toBe(one);
  });

  it('keeps every line of a result whose tool is not a command, whatever it ends with', () => {
    const content = `a\n${written({ state: 'complete', truncated: true })}`;

    expect(strip(content, false)).toBe(content);
  });

  it('keeps a reference followed by notes core does not write for that state', () => {
    const [reference, preview, incomplete] = written({
      state: 'incomplete',
      truncated: true,
      reason: 'the log is full',
    }).split('\n');
    const [complete] = written({ state: 'complete', truncated: false }).split('\n');

    for (const content of [
      `a\n${complete}\n${incomplete}`,
      `a\n${reference}\n${preview}`,
      `a\n${reference}\n${incomplete}\n${preview}`,
      `a\n${reference}\n${preview}\n${preview}`,
    ]) {
      expect(strip(content)).toBe(content);
    }
  });

  it('keeps near misses of the line: uppercase hex, no paren, extra space, CRLF, a blank line after', () => {
    const line = written({ state: 'complete', truncated: false });

    for (const content of [
      `a\n${line.replace(REF, REF.toUpperCase())}`,
      `a\n${line.slice(0, -1)}`,
      `a\n${line.replace('stored, ', 'stored,  ')}`,
      `a\n${line}\r`,
      `a\n${line}\n`,
      `a\n${line} `,
    ]) {
      expect(strip(content)).toBe(content);
    }
  });

  it('keeps a result that has no reference, whatever it ends with', () => {
    for (const content of [
      '',
      'out',
      'out\n',
      'Full output: yes',
      'out\nFull output: output_ref=x',
    ]) {
      expect(strip(content)).toBe(content);
    }
  });

  it('keeps a line that starts like the reference but is not what core writes', () => {
    const content = `out\nFull output: output_ref=${REF} (126 bytes stored, complete) and more`;

    expect(strip(content)).toBe(content);
  });

  it('keeps a reference line that is not the end of the result', () => {
    const content = `${written({ state: 'complete', truncated: false })}\nthen the command printed this`;

    expect(strip(content)).toBe(content);
  });

  it('keeps a note that has no reference line above it', () => {
    const [, note] = written({ state: 'complete', truncated: true }).split('\n');
    const content = `out\n${note}`;

    expect(strip(content)).toBe(content);
  });
});
