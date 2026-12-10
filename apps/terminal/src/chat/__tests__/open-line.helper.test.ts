import { describe, expect, it } from 'vitest';
import { trackOpenLine } from '../open-line.helper.js';

describe('trackOpenLine', () => {
  it('passes every write on as it is', () => {
    const written: string[] = [];
    const tracked = trackOpenLine((text) => written.push(text));

    tracked.write('a');
    tracked.write('');
    tracked.write('b\n');

    expect(written).toEqual(['a', '', 'b\n']);
  });

  it('has a line open after text that does not end in a line break, and none after one that does', () => {
    const tracked = trackOpenLine(() => undefined);

    expect(tracked.open()).toBe(false);

    tracked.write('streaming');

    expect(tracked.open()).toBe(true);

    tracked.write(' more');

    expect(tracked.open()).toBe(true);

    tracked.write('end\n');

    expect(tracked.open()).toBe(false);
  });

  it('keeps what an empty write finds: it is no pause in a line', () => {
    const tracked = trackOpenLine(() => undefined);

    tracked.write('open');
    tracked.write('');

    expect(tracked.open()).toBe(true);
  });
});
