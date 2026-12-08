import { describe, expect, it } from 'vitest';
import { approvalIdSchema } from '@sheavly/protocol/approval/approval.validator';
import { callIdSchema } from '@sheavly/protocol/message/message.validator';
import { openScreen } from '../testing/chat-screen.fake.js';
import { EMPTY_BRACKETED_PASTE } from '../tui.constants.js';

const CTRL_V = '\u0016';
const PASTED_TEXT = '\u001b[200~some pasted text\u001b[201~';

describe.each(['classic', 'react'] as const)('ChatScreen (%s): the clipboard', (renderer) => {
  const open = () => openScreen({ renderer });

  it('stages it on Ctrl+V, leaving what is typed where it is', async () => {
    const { type, sent, text } = open();

    await type('look at ');
    await type(CTRL_V);

    expect(sent).toEqual(['/paste']);
    expect(text()).toContain('look at');
  });

  it('stages it on a paste of no text, which the editor would drop without a word', async () => {
    const { type, sent } = open();

    await type(EMPTY_BRACKETED_PASTE);

    expect(sent).toEqual(['/paste']);
  });

  it('leaves a paste that has text to the editor, and sends nothing', async () => {
    const { type, sent, text } = open();

    await type(PASTED_TEXT);

    expect(sent).toEqual([]);
    expect(text()).toContain('some pasted text');
  });

  it('stages it on Ctrl+V while an approval waits too, answering nothing', async () => {
    const { screen, type, sent, answers } = open();

    screen.ask({
      id: approvalIdSchema.parse('00000000-0000-4000-8000-0000000000a1'),
      callId: callIdSchema.parse('c1'),
      tool: 'run_command',
      command: 'npm test',
      concerns: [{ argument: 'npm test', reason: 'is not allowed yet' }],
      options: ['approve', 'skip'],
    });
    await type(CTRL_V);

    expect(sent).toEqual(['/paste']);
    expect(answers).toEqual([]);
    expect(screen.asking).toBe(true);
  });
});
