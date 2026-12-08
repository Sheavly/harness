import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const VIEWS = join(import.meta.dirname, '..');

/** The hooks of Ink that read the keyboard, take focus or paste, or hold the input stream. */
const INPUT_HOOKS = ['useInput', 'useFocus', 'useFocusManager', 'usePaste', 'useStdin', 'useApp'];

/** Every source file of the views folder, tests aside: what ships in the catalogue and what draws it in tests. */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);

    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sources(path);

    return /\.(ts|tsx)$/.test(entry.name) ? [path] : [];
  });
}

/** The names a file imports from `ink`, `type` markers dropped. */
function inkImports(file: string): string[] {
  const braces = [...readFileSync(file, 'utf8').matchAll(/import\s*\{([^}]*)\}\s*from\s*'ink'/g)];

  return braces
    .flatMap((match) => (match[1] ?? '').split(','))
    .map((name) => name.trim().replace(/^type\s+/, ''))
    .filter(Boolean);
}

describe('the views are drawn inert: they read no keyboard, focus or paste', () => {
  const files = sources(VIEWS);

  it('reads the catalogue, the frame and the fakes (the folder is not empty)', () => {
    expect(files.length).toBeGreaterThan(30);
    expect(files.some((file) => file.endsWith('form.component.tsx'))).toBe(true);
  });

  it.each(INPUT_HOOKS)('no file of the views folder mentions %s', (hook) => {
    const users = files.filter((file) =>
      new RegExp(`\\b${hook}\\b`).test(readFileSync(file, 'utf8')),
    );

    expect(users).toEqual([]);
  });

  it('imports nothing from ink but the layout and text components, and its render function', () => {
    const allowed = new Set(['Box', 'Text', 'Static', 'Newline', 'Spacer', 'renderToString']);
    const imported = files.flatMap(inkImports);

    expect(imported.filter((name) => !allowed.has(name))).toEqual([]);
    expect(imported.length).toBeGreaterThan(0);
  });
});
