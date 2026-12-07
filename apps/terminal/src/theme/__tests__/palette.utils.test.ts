import { styleText, stripVTControlCharacters } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createPalette, defaultPalette } from '../palette.utils.js';
import { THEMES } from '../theme.constants.js';
import type { AnsiColor, Theme } from '../theme.types.js';

type Painter = (text: string) => string;

/** Every colour a theme uses, with the role it is for, as `group.role`. */
function rolesOf(theme: Theme): [string, AnsiColor][] {
  return Object.entries(theme).flatMap(([group, roles]) =>
    Object.entries(roles).map(([role, color]): [string, AnsiColor] => [`${group}.${role}`, color]),
  );
}

describe('createPalette', () => {
  it('paints text in the colour a role has, and keeps the text', () => {
    const palette = createPalette(THEMES.default);

    expect(palette.paint.status.error('boom')).toBe('\u001b[31mboom\u001b[39m');
    expect(palette.paint.status.success('ok')).toBe('\u001b[32mok\u001b[39m');
    expect(palette.paint.text.secondary('dim')).toBe('\u001b[90mdim\u001b[39m');
    expect(stripVTControlCharacters(palette.paint.diff.added('+ a'))).toBe('+ a');
  });

  it('styles whatever stdout is: the screen draws to its own terminal', () => {
    expect(defaultPalette.paint.text.accent('x')).not.toBe('x');
  });

  it('gives the colours it paints with, for what draws through Ink', () => {
    const palette = createPalette(THEMES.colorblind);

    expect(palette.colors.status.success).toBe('blueBright');
    expect(palette.paint.status.success('ok')).toBe('\u001b[94mok\u001b[39m');
  });

  it('paints every role of every theme in the colour that theme gives it', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
      const palette = createPalette(theme);

      // Every role the theme defines, found by walking it, so a role added later is covered too.
      for (const [role, color] of rolesOf(theme)) {
        const [group = '', name2 = ''] = role.split('.');
        const painters = palette.paint as unknown as Record<string, Record<string, Painter>>;

        expect(painters[group]?.[name2]?.('x'), `${name} ${role}`).toBe(
          styleText(color, 'x', { validateStream: false }),
        );
      }
    }
  });

  it('defines every role in every theme, with a painter for each', () => {
    const roleNames = (theme: Theme) => rolesOf(theme).map(([role]) => role);
    const [first = [], ...others] = Object.values(THEMES).map(roleNames);

    expect(first.length).toBeGreaterThanOrEqual(12);
    for (const other of others) expect(other).toEqual(first);

    for (const theme of Object.values(THEMES)) {
      for (const [role, color] of rolesOf(theme)) expect(color, role).toBeTruthy();
    }
  });
});

describe('THEMES', () => {
  it('tells the two sides of every pair apart, in every theme', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
      expect(theme.status.success, name).not.toBe(theme.status.error);
      expect(theme.diff.added, name).not.toBe(theme.diff.removed);
      expect(theme.status.warning, name).not.toBe(theme.status.error);
      expect(theme.text.secondary, name).not.toBe(theme.text.accent);
    }
  });

  it('gives the default theme these colours', () => {
    expect(rolesOf(THEMES.default).map(([role, color]) => `${role}=${color}`)).toEqual([
      'text.secondary=gray',
      'text.accent=cyan',
      'status.success=green',
      'status.error=red',
      'status.warning=yellow',
      'diff.added=green',
      'diff.removed=red',
      'code.string=green',
      'code.number=yellow',
      'code.inline=yellow',
      'identity.agent=magenta',
      'identity.extension=blue',
    ]);
  });

  it('keeps cyan for one meaning, what can be acted on: no other role takes the accent’s colour', () => {
    for (const [name, theme] of Object.entries(THEMES)) {
      const sharing = rolesOf(theme).filter(
        ([role, color]) => role !== 'text.accent' && color === theme.text.accent,
      );

      expect(sharing, name).toEqual([]);
    }
  });

  it('tells a sub-agent from an extension, and both from the accent and the statuses, in the default theme', () => {
    const { identity, status, text } = THEMES.default;
    const colours = [identity.agent, identity.extension, text.accent, status.error, status.success];

    expect(new Set(colours).size).toBe(colours.length);
  });

  it('keeps the colourblind theme’s success and failure apart, and its sub-agent and extension too', () => {
    const { identity, status, diff } = THEMES.colorblind;

    expect(status.success).not.toBe(status.error);
    expect(diff.added).not.toBe(diff.removed);
    expect(identity.agent).not.toBe(identity.extension);
  });

  it('leaves red and green out of the colourblind theme altogether', () => {
    const reddish = /^(red|green)/;

    for (const [role, color] of rolesOf(THEMES.colorblind)) {
      expect(color, role).not.toMatch(reddish);
    }
  });

  it('uses only colours the terminal itself defines, never a fixed hex', () => {
    for (const theme of Object.values(THEMES)) {
      for (const [role, color] of rolesOf(theme)) {
        expect(color, role).toMatch(/^[a-z]+$/i);
      }
    }
  });
});
