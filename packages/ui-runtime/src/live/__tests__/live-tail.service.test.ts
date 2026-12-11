import { describe, expect, it } from 'vitest';
import {
  MAX_LIVE_BUFFER_CHARS,
  MAX_LIVE_CHUNK_BYTES,
  MAX_LIVE_LINE_CHARS,
} from '../live.constants.js';
import { LiveTail } from '../live-tail.service.js';

const encode = (text: string) => new TextEncoder().encode(text);

function tailOf(chunks: Uint8Array[], tail = 10): string[] {
  const live = new LiveTail({ tail });

  for (const chunk of chunks) live.push(chunk);

  return live.lines();
}

describe('LiveTail decoding', () => {
  it('decodes a character split across chunks once, not as two replacement characters', () => {
    const bytes = encode('é€😀\n');

    for (let cut = 1; cut < bytes.length; cut += 1) {
      expect(tailOf([bytes.subarray(0, cut), bytes.subarray(cut)])).toEqual(['é€😀']);
    }
  });

  it('turns invalid bytes into U+FFFD', () => {
    expect(tailOf([Uint8Array.of(0x61, 0xff, 0x62, 0x0a)])).toEqual(['a\uFFFDb']);
  });

  it('turns a character cut off by the end of the stream into U+FFFD on finish', () => {
    const live = new LiveTail({ tail: 5 });

    live.push(encode('€').subarray(0, 2));
    live.finish();

    expect(live.lines()).toEqual(['\uFFFD']);
  });
});

describe('LiveTail lines', () => {
  it('splits on newlines and keeps the line still being written last', () => {
    expect(tailOf([encode('one\ntwo\nthr'), encode('ee')])).toEqual(['one', 'two', 'three']);
  });

  it('keeps a carriage return in its line for the escape rule to handle', () => {
    expect(tailOf([encode('a\r\nprogress 1\rprogress 2\n')])).toEqual([
      'a\r',
      'progress 1\rprogress 2',
    ]);
  });

  it('keeps an empty line between two newlines', () => {
    expect(tailOf([encode('a\n\nb\n')])).toEqual(['a', '', 'b']);
  });

  it('keeps at most tail lines, the newest', () => {
    const text = Array.from({ length: 50 }, (_, index) => `line ${index}\n`).join('');

    expect(tailOf([encode(text)], 3)).toEqual(['line 47', 'line 48', 'line 49']);
  });

  it('counts the line being written in the tail', () => {
    expect(tailOf([encode('a\nb\nc')], 2)).toEqual(['b', 'c']);
  });

  it('changes its version when a chunk adds text and not when it adds nothing', () => {
    const live = new LiveTail({ tail: 5 });

    live.push(encode('a'));

    const before = live.version();

    live.push(new Uint8Array());

    expect(live.version()).toBe(before);

    live.push(encode('b'));

    expect(live.version()).not.toBe(before);
  });
});

describe('LiveTail bounds', () => {
  it('cuts a line without a newline at the line cap and drops the rest of it', () => {
    const live = new LiveTail({ tail: 5 });

    live.push(encode('x'.repeat(MAX_LIVE_LINE_CHARS - 2)));
    live.push(encode('y'.repeat(50)));
    live.push(encode('z\nnext\n'));

    const [first, second] = live.lines();

    expect(first).toHaveLength(MAX_LIVE_LINE_CHARS);
    expect(first?.endsWith('yy')).toBe(true);
    expect(second).toBe('next');
  });

  it('does not end a cut line on half of a surrogate pair', () => {
    const live = new LiveTail({ tail: 5 });

    live.push(encode(`${'a'.repeat(MAX_LIVE_LINE_CHARS - 1)}😀\n`));

    const [line] = live.lines();

    expect(line).toBe('a'.repeat(MAX_LIVE_LINE_CHARS - 1));
  });

  it('drops the oldest lines when the kept characters pass the buffer cap', () => {
    const live = new LiveTail({ tail: 10_000 });
    const line = `${'k'.repeat(MAX_LIVE_LINE_CHARS - 1)}\n`;

    for (let count = 0; count < 100; count += 1) live.push(encode(line));

    const kept = live.lines().join('').length;

    expect(kept).toBeLessThanOrEqual(MAX_LIVE_BUFFER_CHARS);
    expect(live.lines().length).toBeGreaterThan(1);
  });

  it('keeps the last bytes of a chunk past the chunk cap and drops its head', () => {
    const live = new LiveTail({ tail: 3 });

    live.push(encode(`head\n${'x'.repeat(MAX_LIVE_CHUNK_BYTES)}\nend\n`));

    expect(live.lines()).not.toContain('head');
    expect(live.lines().at(-1)).toBe('end');
  });

  it('holds no more finished lines than the tail through a flood', () => {
    const live = new LiveTail({ tail: 2 });

    for (let count = 0; count < 20_000; count += 1) live.push(encode(`row ${count}\n`));

    expect(live.lines()).toEqual(['row 19998', 'row 19999']);
    expect(live.retainedLines()).toBe(2);
  });
});

describe('LiveTail hostile bytes', () => {
  it('holds escape sequences and controls as text for the escape rule, never as lines', () => {
    const lines = tailOf([encode('a\u001b[2J\u001b]0;pwned\u0007\nb\n')]);

    expect(lines).toHaveLength(2);
    expect(lines[1]).toBe('b');
  });

  it('does not treat a C1 newline or a line separator as a line break', () => {
    expect(tailOf([encode('a\u0085b\u2028c\n')])).toHaveLength(1);
  });
});
