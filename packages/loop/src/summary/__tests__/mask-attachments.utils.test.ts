import { describe, expect, it } from 'vitest';
import type { StoredAttachment } from '@sheavly/protocol/attachment/attachment.types';
import { attachmentRefSchema } from '@sheavly/protocol/attachment/attachment.validator';
import type { Message, ToolMessage } from '@sheavly/protocol/message/message.types';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { maskOldToolOutput } from '../mask.utils.js';

const image = (name: string): StoredAttachment => ({
  attachment: attachmentRefSchema.parse(crypto.randomUUID()),
  mediaType: 'image/png',
  name,
  bytes: 70,
});
const call = (id: string): Message => ({
  role: 'assistant',
  content: '',
  toolCalls: [{ id: callIdSchema.parse(id), name: 'shoot', input: {} }],
});
const result = (id: string, content: string, attachments?: StoredAttachment[]): ToolMessage => ({
  role: 'tool',
  toolCallId: callIdSchema.parse(id),
  content,
  isError: false,
  ...(attachments && { attachments }),
});
const prompt: Message = { role: 'user', content: 'go' };
/** `count` call and result pairs; each result has `size` characters and one image. */
const shots = (count: number, size: number): { view: Message[]; files: StoredAttachment[] } => {
  const files = Array.from({ length: count }, (_, index) => image(`s${String(index)}.png`));
  const view = files.flatMap((file, index): Message[] => [
    call(`c${String(index)}`),
    result(`c${String(index)}`, `shot ${String(index)} ${'x'.repeat(size)}`, [file]),
  ]);

  return { view: [prompt, ...view], files };
};
const tools = (view: readonly Message[]) => view.filter((message) => message.role === 'tool');

describe('maskOldToolOutput and attachments', () => {
  it('counts the images of old results, so a view of small results with many images is masked', () => {
    const { view } = shots(30, 50);
    const plain = view.map((message) =>
      message.role === 'tool' ? { ...message, attachments: undefined } : message,
    );

    // 30 images cost about 48k tokens: past 40% of a 100k window. The same text alone costs ~600.
    expect(maskOldToolOutput({ view, window: 100_000 })).not.toBe(view);
    expect(maskOldToolOutput({ view: plain as Message[], window: 100_000 })).toBe(plain);
  });

  it('drops the attachments of a hidden result from the view and names each by its reference', () => {
    const { view, files } = shots(30, 2_000);
    const masked = tools(maskOldToolOutput({ view, window: 30_000 }));
    const first = masked[0];

    expect(first).not.toHaveProperty('attachments');
    expect(first?.content).toContain('[An earlier tool result of');
    expect(first?.content).toContain(
      '[The attachments of an earlier tool result were left out to save room.',
    );
    expect(first?.content).toContain(`attachment=${files[0]?.attachment}`);
  });

  it('keeps the attachments of the results it keeps whole', () => {
    const { view, files } = shots(30, 2_000);
    const masked = tools(maskOldToolOutput({ view, window: 30_000 }));
    const newest = masked.at(-1);

    expect(newest).toMatchObject({ attachments: [{ attachment: files[29]?.attachment }] });
    expect(newest?.content).toContain('shot 29');
  });

  it('drops the files of an old result too short to be hidden, and keeps its text', () => {
    const { view, files } = shots(30, 2_000);
    const small = result('s', 'ok', [image('tiny.png')]);
    const masked = tools(
      maskOldToolOutput({ view: [prompt, call('s'), small, ...view.slice(1)], window: 30_000 }),
    );

    expect(masked[0]).not.toHaveProperty('attachments');
    expect(masked[0]?.content).toMatch(/^ok\n\[The attachments of an earlier tool result/);
    expect(files).toHaveLength(30);
  });

  it('changes nothing stored: the messages it was given still hold their files', () => {
    const { view } = shots(30, 2_000);
    const before = structuredClone(view);

    maskOldToolOutput({ view, window: 30_000 });

    expect(view).toEqual(before);
  });

  it('leaves a result with no files exactly as it did before', () => {
    const view: Message[] = [prompt];

    for (let index = 0; index < 30; index += 1) {
      view.push(call(`c${String(index)}`), result(`c${String(index)}`, 'y'.repeat(2_000)));
    }

    const masked = tools(maskOldToolOutput({ view, window: 30_000 }));

    expect(masked[0]?.content).not.toContain('attachments');
    expect(masked[0]?.content).toMatch(/^\[An earlier tool result of \d+ characters was hidden/);
  });
});
