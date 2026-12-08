import { stripVTControlCharacters } from 'node:util';
import { renderToString } from 'ink';
import { createElement, type ReactNode } from 'react';
import { withoutSgr } from '../../markdown/testing/terminal-escapes.fake.js';
import { createPalette } from '../../theme/palette.utils.js';
import { THEMES } from '../../theme/theme.constants.js';
import { ViewEnvironment } from '../view-environment.component.js';

const OSC8 = '\u001b]8;;';
const STRING_TERMINATOR = '\u001b\\';

type DrawParams = {
  node: ReactNode;
  columns: number;
  noColor?: boolean;
  theme?: 'default' | 'colorblind';
};

/** `node` as Ink draws it at `columns`, escape codes included: what a terminal would be sent. */
export function drawRaw(params: DrawParams): string {
  const { node, columns, noColor = false, theme = 'default' } = params;

  return renderToString(
    createElement(
      ViewEnvironment,
      { columns, palette: createPalette(THEMES[theme]), noColor },
      node,
    ),
    { columns },
  );
}

/** `node` as the reader sees it: one string per row, escape codes stripped. */
export function drawRows(params: DrawParams): string[] {
  return stripVTControlCharacters(drawRaw(params)).split('\n');
}

/** What is left of a raw frame once the styling (SGR) and links (OSC 8) the views draw are taken out: nothing in it may be an escape. */
export function withoutOwnEscapes(raw: string): string {
  const [first = '', ...links] = withoutSgr({ text: raw }).split(OSC8);

  // Each piece after an OSC 8 opener is the URL, then the string terminator; one that has no
  // terminator is not a link of ours, and stays whole for the test to find.
  return links.reduce((text, piece) => {
    const end = piece.indexOf(STRING_TERMINATOR);

    return end < 0
      ? `${text}${OSC8}${piece}`
      : `${text}${piece.slice(end + STRING_TERMINATOR.length)}`;
  }, first);
}
