import { describe, expect, it } from 'vitest';
import { openSession } from '../session.helper.js';

describe('resume argument validation', () => {
  it('refuses a resume word that is not an id before starting a backend', async () => {
    await expect(
      openSession({ env: {}, args: ['--resume', 'not-a-uuid'], write: () => undefined }),
    ).rejects.toThrow('--resume requires a conversation id');
  });
});
