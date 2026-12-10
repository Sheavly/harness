import { describe, expect, it, vi } from 'vitest';
import { NO_PANELS_SAID } from '../../views/panel-list.constants.js';
import { recordingChat } from '../testing/chat-session.fake.js';

describe('/views in a chat session', () => {
  it('prints the list of the panels the screen gives', async () => {
    const panels = { list: vi.fn(() => 'Panels (1):\n 1. x'), show: vi.fn(() => 'drawn') };
    const chat = recordingChat({ panels });

    chat.session.submit('/views');
    await chat.session.handled();

    expect(chat.output()).toBe('Panels (1):\n 1. x\n');
    expect(panels.show).not.toHaveBeenCalled();
  });

  it('prints the panel the screen draws for what was typed', async () => {
    const panels = { list: vi.fn(() => 'list'), show: vi.fn((target: string) => `drew ${target}`) };
    const chat = recordingChat({ panels });

    chat.session.submit('/views build/main');
    await chat.session.handled();

    expect(panels.show).toHaveBeenCalledWith('build/main');
    expect(chat.output()).toBe('drew build/main\n');
  });

  it('says there are no panels where the screen gave none, for the list and for a panel', async () => {
    const chat = recordingChat();

    chat.session.submit('/views');
    chat.session.submit('/views 1');
    await chat.session.handled();

    expect(chat.output()).toBe(`${NO_PANELS_SAID}\n${NO_PANELS_SAID}\n`);
  });

  it('is helped with the three ways to name a panel and the one that always works', async () => {
    const chat = recordingChat();

    chat.session.submit('/help');
    await chat.session.handled();

    const help = chat.output().replaceAll('\n', ' ');

    expect(help).toContain('/views <n>, /views <key> or /views <extension>/<key>');
    expect(help).toContain('/views <n> always works');
  });

  it('refuses more than one panel and never sends the line to the model', async () => {
    const chat = recordingChat();

    chat.session.submit('/views a b');
    await chat.session.handled();

    expect(chat.output()).toContain('/views takes at most one panel');
    expect(chat.fake.submitted).toEqual([]);
  });
});
