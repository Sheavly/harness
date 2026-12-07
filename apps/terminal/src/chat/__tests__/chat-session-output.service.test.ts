import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createChatLook } from '../../render/chat-look.utils.js';
import { itemFeed } from '../../testing/item-feed.fake.js';
import { NO_OUTPUTS_TEXT } from '../../outputs/outputs.constants.js';
import { hearAll, recordingChat, settle } from '../testing/chat-session.fake.js';

const content = Array.from({ length: 12 }, (_, index) => `line ${index + 1}`).join('\n');

function scene() {
  const chat = recordingChat({ look: createChatLook() });

  hearAll({
    session: chat.session,
    items: [itemFeed.toolDone({ n: 1, callId: 'c1', description: 'Run', result: { content } })],
  });

  return chat;
}

describe('ChatSession: /output and Ctrl+O', () => {
  it('lists the outputs kept and shows one in full', async () => {
    const chat = scene();

    chat.session.submit('/output');
    chat.session.submit('/output #1');
    await settle();

    const shown = stripVTControlCharacters(chat.output());

    expect(shown).toContain('#1  Run  $ c1 · 12 lines');
    expect(shown).toContain('▾ Run  $ c1 · #1\n    line 1\n');
    expect(shown).toContain('    line 12\n');
  });

  it('says there is none before a step has output cut', async () => {
    const chat = recordingChat({ look: createChatLook() });

    chat.session.submit('/output');
    await settle();

    expect(chat.output()).toContain(NO_OUTPUTS_TEXT);
  });

  it('expands the newest collapsed line with Ctrl+O: the output, when it came last', () => {
    const chat = scene();

    expect(stripVTControlCharacters(chat.session.describeLatest())).toContain('▾ Run  $ c1 · #1');
  });
});
