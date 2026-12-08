import { stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { hearAll, recordingChat } from '../../chat/testing/chat-session.fake.js';
import { stepKindItems } from '../../chat/testing/step-kinds.fake.js';
import { renderMarkdown } from '../../markdown/render-markdown.utils.js';
import { createPalette, defaultPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { echoText } from '../../tui/view.utils.js';
import { createChatLook } from '../chat-look.utils.js';

const ESCAPE = String.fromCodePoint(27);
const CYAN = `${ESCAPE}[36m`;

/** What the chat look writes, with its colours, for a step of each kind. */
function transcript(look = createChatLook()) {
  const chat = recordingChat({ look });

  hearAll({ session: chat.session, items: stepKindItems() });

  return chat.output();
}

describe('colour roles in the transcript', () => {
  const drawn = transcript();

  it('uses no cyan for a step, a sub-agent, a task, an extension, a state or a result', () => {
    expect(drawn).not.toContain(CYAN);
  });

  it('gives a tool step a bold glyph, a sub-agent its own colour and an extension its own', () => {
    const { identity } = defaultPalette.paint;

    expect(drawn).toContain('\u001b[1m⏺');
    expect(drawn).toContain(identity.agent('◆'));
    expect(drawn).toContain(identity.extension('⬡'));
    expect(identity.agent('◆')).not.toBe(identity.extension('⬡'));
  });

  it('shows a running extension node by its word, not by a colour of its own', () => {
    expect(drawn).toMatch(/Deploy[^\n]*\[deploy\.run\][^\n]* running/);
    // `ESC[39m` is a colour being closed, not one opened.
    expect(drawn).not.toMatch(new RegExp(`${ESCAPE}\\[3[0-8]m running`));
  });

  it('keeps the outcome colours for outcomes: the sub-agent ended in green, with its word', () => {
    expect(drawn).toContain(defaultPalette.paint.status.success('completed'));
  });

  it('draws the same words, whatever the theme', () => {
    const colorblind = transcript(createChatLook({ palette: createPalette(THEMES.colorblind) }));

    expect(stripVTControlCharacters(colorblind)).toBe(stripVTControlCharacters(drawn));
  });

  it('marks the message you sent with a bold glyph and no colour', () => {
    expect(echoText({ text: 'hi' })).not.toContain(CYAN);
  });
});

describe('cyan in a reply means what can be opened', () => {
  const palette = defaultPalette;
  const rendered = renderMarkdown({
    markdown: 'See [the docs](https://example.com) and `retry.ts`.\n\n```ts\nconst a = 1;\n```\n',
    width: 80,
    palette,
  }).join('\n');

  it('paints a link in the accent and inline code in its own role', () => {
    expect(rendered).toMatch(new RegExp(`${ESCAPE}\\[36m${ESCAPE}\\[4m[^\\n]*the docs`));
    expect(rendered).toContain(palette.paint.code.inline('retry.ts'));
  });

  it('paints nothing else cyan: not a keyword, a bullet or a border', () => {
    const cyanSpans = rendered.split(CYAN).length - 1;

    expect(cyanSpans).toBe(1);
  });
});
