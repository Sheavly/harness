import { describe, expect, it } from 'vitest';
import { fakeShell } from '../../testing/shell-environment.fake.js';
import { exchangeLaunchCode } from '../exchange-code.helper.js';

const CODE = 'aB3_-'.repeat(8) + 'xyz';
const STATUS_ANSWER = (status: number) => () => new Response(null, { status });

describe('trading the launch code', () => {
  it('posts the code as JSON to /session of its own origin, and nothing else', async () => {
    const shell = fakeShell({ code: CODE, answer: STATUS_ANSWER(204) });

    await exchangeLaunchCode({ env: shell.env });

    expect(shell.calls).toHaveLength(1);

    const [call] = shell.calls;

    expect(call?.url.href).toBe(`${shell.origin}/session`);
    expect(call?.method).toBe('POST');
    expect(call?.headers.get('content-type')).toBe('application/json');
    expect(call?.body).toBe(JSON.stringify({ code: CODE }));
    expect([...(call?.headers.keys() ?? [])]).toEqual(['content-type']);
    expect(call?.credentials).toBe('same-origin');
    expect(call?.redirect).toBe('error');
  });

  it('takes the code from the holder exactly once, and a second trade sends nothing', async () => {
    const shell = fakeShell({ code: CODE, answer: STATUS_ANSWER(204) });

    expect(await exchangeLaunchCode({ env: shell.env })).toBe('accepted');
    expect(await exchangeLaunchCode({ env: shell.env })).toBe('none');
    expect(shell.calls).toHaveLength(1);
    expect(shell.timesTaken()).toBe(2);
  });

  it('is accepted on a 204', async () => {
    const shell = fakeShell({ code: CODE, answer: STATUS_ANSWER(204) });

    expect(await exchangeLaunchCode({ env: shell.env })).toBe('accepted');
  });

  it('is refused on a 403, and unreachable on any other status', async () => {
    const refused = fakeShell({ code: CODE, answer: STATUS_ANSWER(403) });
    const broken = fakeShell({ code: CODE, answer: STATUS_ANSWER(502) });

    expect(await exchangeLaunchCode({ env: refused.env })).toBe('refused');
    expect(await exchangeLaunchCode({ env: broken.env })).toBe('unreachable');
  });

  it('is unreachable when the request fails, and the code is gone all the same', async () => {
    const shell = fakeShell({ code: CODE });

    expect(await exchangeLaunchCode({ env: shell.env })).toBe('unreachable');
    expect(await exchangeLaunchCode({ env: shell.env })).toBe('none');
  });

  it('asks for nothing when the address held no code (a reload)', async () => {
    const shell = fakeShell({ answer: STATUS_ANSWER(204) });

    expect(await exchangeLaunchCode({ env: shell.env })).toBe('none');
    expect(shell.calls).toEqual([]);
  });
});
