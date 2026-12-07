import { getCapabilities, Markdown, setCapabilities } from '@earendil-works/pi-tui';
import { visibleControl } from '../render/terminal-text.utils.js';
import { defaultPalette } from '../theme/palette.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { FENCE_END_LINE } from './markdown.constants.js';
import { createMarkdownTheme, createPlainMarkdownTheme } from './markdown-theme.utils.js';
import { keepHeadingMarks } from './plain-headings.utils.js';

/**
 * One Markdown block as terminal lines, each at most `width` columns and without the padding
 * the library adds to fill the line. A fenced code block is a rule with its language and the
 * indented code, with no fence lines. With `plain`, no styling is added (`createPlainMarkdownTheme`), a
 * heading keeps its `#`s (`keepHeadingMarks`) and a link shows its address after its text, since a hyperlink escape would be stripped; otherwise
 * it is coloured by `palette`, the default theme's if none, and a link is a hyperlink where the
 * terminal opens them.
 */
export function renderMarkdown(params: {
  markdown: string;
  width: number;
  plain?: boolean;
  palette?: Palette;
}): string[] {
  const { markdown, width, plain = false, palette = defaultPalette } = params;
  const theme = plain ? createPlainMarkdownTheme() : createMarkdownTheme(palette);
  // The end-of-block marker is a NUL the theme writes; a NUL in the text itself is shown as its
  // code first, so no line of the text can be mistaken for the marker and removed.
  const text = markdown.replaceAll(FENCE_END_LINE, visibleControl(FENCE_END_LINE));
  const source = plain ? keepHeadingMarks(text) : text;
  const render = () => new Markdown(source, 0, 0, theme).render(Math.max(1, width));
  const lines = plain ? withoutHyperlinks(render) : render();

  // A code block's closing fence is not printed: the theme marked its line to be removed here.
  return lines.filter((line) => !line.includes(FENCE_END_LINE)).map((line) => line.trimEnd());
}

/**
 * Runs `render` as if the terminal opened no links, which is how the library decides to print an
 * address. It sets a setting the library keeps for the whole process, so `render` must not wait.
 */
function withoutHyperlinks<T>(render: () => T): T {
  const detected = getCapabilities();

  setCapabilities({ ...detected, hyperlinks: false });

  try {
    return render();
  } finally {
    setCapabilities(detected);
  }
}
