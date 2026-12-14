import { describe, expect, it } from 'vitest';
import { UsageError } from '../../errors/cli.errors.js';
import { parseWebArgs } from '../web-args.utils.js';

describe('parseWebArgs', () => {
  it('opens the browser and uses the built page when there are no arguments', () => {
    expect(parseWebArgs([])).toEqual({ open: true, devServer: undefined });
  });

  it('reads --no-open and --dev-server <url>, in any order', () => {
    expect(parseWebArgs(['--no-open'])).toEqual({ open: false, devServer: undefined });
    expect(parseWebArgs(['--dev-server', 'http://127.0.0.1:5173'])).toEqual({
      open: true,
      devServer: 'http://127.0.0.1:5173',
    });
    expect(parseWebArgs(['--dev-server', 'http://127.0.0.1:5173', '--no-open'])).toEqual({
      open: false,
      devServer: 'http://127.0.0.1:5173',
    });
  });

  it('refuses a missing URL, another flag as the URL, a repeated flag and anything else', () => {
    const refused = [
      ['--dev-server'],
      ['--dev-server', '--no-open'],
      ['--no-open', '--no-open'],
      ['--dev-server', 'http://127.0.0.1:1', '--dev-server', 'http://127.0.0.1:2'],
      ['--port', '8080'],
      ['http://127.0.0.1:5173'],
      ['--NO-OPEN'],
    ];

    for (const args of refused) {
      expect(() => parseWebArgs(args), args.join(' ')).toThrow(UsageError);
    }
  });

  it('does not repeat an argument in its message', () => {
    let message = '';

    try {
      parseWebArgs(['a-pasted-secret-value']);
    } catch (caughtError) {
      message = (caughtError as Error).message;
    }

    expect(message).toContain('sheavly web');
    expect(message).not.toContain('a-pasted-secret-value');
  });
});
