import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CHAT_COMMANDS, CHAT_HELP } from '../chat.constants.js';

const CHAT_DOC = readFileSync(
  path.join(path.dirname(fileURLToPath(import.meta.url)), '../../../docs/chat.md'),
  'utf8',
);

/** Whether `text` names the command as a whole word: `/attach` is not found in `/attachments`. */
const names = (text: string, command: string) => new RegExp(`${command}(?![a-z-])`).test(text);

describe('the chat commands are documented', () => {
  // `/help` is what prints the list, so the list does not name it.
  it.each(CHAT_COMMANDS.filter((command) => command !== '/help'))('%s is in /help', (command) => {
    expect(names(CHAT_HELP, command)).toBe(true);
  });

  it.each(CHAT_COMMANDS)('%s is in docs/chat.md', (command) => {
    expect(names(CHAT_DOC, command)).toBe(true);
  });
});
