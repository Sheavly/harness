import type { MarkdownTheme } from '@earendil-works/pi-tui';
import { bold, italic, strikethrough, underline } from '../render/style.utils.js';
import type { Palette } from '../theme/theme.types.js';
import { fenceRule } from './fence-rule.utils.js';
import { escapeCodeLine, highlightCode } from './highlight-code.utils.js';
import { FENCE_END_LINE, FENCE_RULE_WIDTH } from './markdown.constants.js';
import type { CodePaint } from './markdown.types.js';

const plain = (text: string): string => text;

/**
 * How code is coloured by `palette`. No part of it is told apart by colour alone: a keyword, a
 * tag and an at-rule are bold, a comment is italic, a type and a CSS selector are underlined, a
 * string or a regular expression is recognised by its quotes or slashes, a number by its digits,
 * and a decorator, a variable or a property by its `@`, `$`, `--` or the `:` after it.
 */
export function createCodePaint(palette: Palette): CodePaint {
  const { text, code } = palette.paint;

  return {
    // Bold only: colour is kept for meanings, and cyan for what can be acted on.
    keyword: bold,
    string: code.string,
    number: code.number,
    comment: (line) => text.secondary(italic(line)),
    type: underline,
    regex: code.string,
    decorator: code.inline,
    tag: bold,
    attribute: code.inline,
    property: code.inline,
    selector: underline,
    variable: code.inline,
  };
}

/**
 * How a reply's Markdown looks in `palette`'s colours: restrained, like the rest of the chat.
 * Structure (list markers, quote bars, code borders) is secondary, emphasis is the terminal's
 * own, and only links (the accent, what can be opened) and inline code (its own role) take a
 * colour. One theme draws one block: it is stateful, see `fenceBorders`.
 */
export function createMarkdownTheme(palette: Palette): MarkdownTheme {
  const { secondary, accent } = palette.paint.text;
  const paint = createCodePaint(palette);

  return {
    heading: bold,
    link: (text) => accent(underline(text)),
    linkUrl: secondary,
    code: palette.paint.code.inline,
    codeBlock: plain,
    codeBlockBorder: fenceBorders(secondary),
    quote: secondary,
    quoteBorder: secondary,
    hr: secondary,
    listBullet: secondary,
    bold,
    italic,
    strikethrough,
    underline,
    highlightCode: (code, lang) => highlightCode({ code, lang, paint }),
  };
}

/**
 * For a screen that strips styling (`NO_COLOR`): no escape codes at all, and the two spans whose
 * meaning styling carried are written out, inline code in backticks and a strike-through in
 * `~~`. Bold and italic are only emphasis, and stay unmarked: the library draws a table's header
 * and a quote's text with the same styles, and a marker would break the table's widths. A
 * heading keeps its `#`s because the source is rewritten first (`keepHeadingMarks`). One theme
 * draws one block: it is stateful, see `fenceBorders`.
 */
export function createPlainMarkdownTheme(): MarkdownTheme {
  return {
    heading: plain,
    link: plain,
    linkUrl: plain,
    code: (text) => `\`${text}\``,
    codeBlock: plain,
    codeBlockBorder: fenceBorders(plain),
    quote: plain,
    quoteBorder: plain,
    hr: plain,
    listBullet: plain,
    bold: plain,
    italic: plain,
    strikethrough: (text) => `~~${text}~~`,
    underline: plain,
    // No colour, but the code is escaped like every other drawn text.
    highlightCode: (code) => code.split('\n').map(escapeCodeLine),
  };
}

/**
 * What the library asks the theme to draw for the two fence lines of a code block, ```` ```ts ````
 * and ```` ``` ````: the first is a rule with the language, in `style`, and the second is
 * `FENCE_END_LINE`, which `renderMarkdown` removes, so a fence line is never printed. The library
 * asks for the two in turn, once per block, and the two lines can't be told apart by their text
 * (a block with no language opens with the same line it closes with), so this counts them.
 */
function fenceBorders(style: (text: string) => string): (text: string) => string {
  let open = false;

  return (text) => {
    if (open) {
      open = false;

      return FENCE_END_LINE;
    }

    open = true;

    return style(fenceRule({ tag: text.slice(3), width: FENCE_RULE_WIDTH }));
  };
}
