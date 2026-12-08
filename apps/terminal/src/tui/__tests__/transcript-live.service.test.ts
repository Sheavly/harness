import { describe, expect, it } from 'vitest';
import { createChatLook } from '../../render/chat-look.utils.js';
import { Renderer } from '../../render/render.service.js';
import { strayControls } from '../../markdown/testing/terminal-escapes.fake.js';
import { defaultPalette } from '../../theme/palette.utils.js';
import { TranscriptSink } from '../transcript-sink.service.js';

const PAYLOADS: [string, string][] = [
  ['OSC 52', 'a\u001b]52;c;Zm9v\u0007b'],
  ['OSC 8', '\u001b]8;;https://evil.example\u0007click\u001b]8;;\u0007'],
  ['CSI', '\u001b[2J\u001b[31mred'],
  ['C1 CSI', '\u009b2Jx\u009d52;c\u009c'],
  ['bidi', 'abc\u202edef\u2066g'],
  ['carriage return', 'safe\rovertyped'],
];

/** Every text a model's reply puts in the live area, drawn through the same sink both screens use. */
function liveTexts(deltas: string[]): string[] {
  const live: string[] = [];
  const sink = new TranscriptSink({
    columns: 80,
    palette: defaultPalette,
    print: () => undefined,
    setLive: (text) => void live.push(text),
    requestRender: () => undefined,
  });
  const renderer = new Renderer(
    sink.write,
    createChatLook({ palette: defaultPalette }),
    sink.reply,
  );

  deltas.forEach((text, seq) => renderer.event({ seq, type: 'text_delta', text }));

  return live;
}

describe('the live area holds the reply as text, never as terminal sequences', () => {
  it.each(PAYLOADS)('%s in a paragraph still being written', (_name, payload) => {
    const live = liveTexts(['Words ', payload]);

    expect(live.at(-1)).toContain('Words ');
    expect(live.flatMap((text) => strayControls(text))).toEqual([]);
    expect(live.at(-1)).not.toContain('\u001b');
  });

  it.each(PAYLOADS)(
    '%s in a code block line that is complete, and in its unfinished line',
    (_name, payload) => {
      const live = liveTexts(['```ts\n', `${payload}\n`, `const x = "${payload}`]);

      expect(live.some((text) => text.includes('const x = '))).toBe(true);
      expect(live.flatMap((text) => strayControls(text))).toEqual([]);
      expect(live.every((text) => !text.includes('\u001b'))).toBe(true);
    },
  );
});
