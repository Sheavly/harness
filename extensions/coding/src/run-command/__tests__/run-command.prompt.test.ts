import { describe, expect, it } from 'vitest';
import { backgroundStartedPrompt, runCommandPrompts } from '../run-command.prompt.js';

const baseDescription =
  'Run a command in the workspace root (or in `cwd`: a folder of the workspace or of a sibling git worktree), without a shell. Chain commands with | && || and ;; ' +
  'redirects (> <), $variables, `backticks`, parentheses and & are not supported, and inside ' +
  "double quotes so is $ (use 'single quotes'; a backslash before other characters is literal, " +
  'so grep -E \'a\\|b\' src and grep -E "a\\|b" src both pass a\\|b). The user is asked before ' +
  'an unapproved base command runs. A session or workspace grant covers all its options and arguments, ' +
  'including paths outside the workspace, secret files, editing/execution options and npx downloads. ' +
  'Examples: find, sed, git diff, npm run test, npx eslint. Chained commands are approved independently. ' +
  'There is no shell glob expansion. If the user skips a command, do not run it again; do what they say.';

const backgroundDescription =
  ' Set background: true for slow finite work, and use start_service for a persistent server or watcher. Do not poll background work.';

const inputPrompts = {
  command: 'The command to run, e.g. `git status`',
  cwd:
    'Folder to run in, absolute or relative to the workspace root (default: the root). ' +
    'It must be inside the workspace or a sibling git worktree of its repo.',
  background:
    'Return a node id immediately. Finite work keeps this prompt alive until its result is delivered, and you are woken then. ' +
    'Finish independent work, then end your turn without tool calls. Do not poll or call await_tasks for one task.',
};

describe('run_command prompt output equivalence', () => {
  it.each([false, true])('preserves metadata with background enabled: %s', (backgroundEnabled) => {
    expect(runCommandPrompts({ backgroundEnabled })).toEqual({
      description: baseDescription + (backgroundEnabled ? backgroundDescription : ''),
      ...inputPrompts,
    });
  });

  it.each([
    [
      true,
      'This finite task keeps this prompt alive until its result is delivered automatically, and you are woken then. Finish independent work, then end your turn without tool calls. Do not poll, call await_tasks for it alone, or repeat the command. To stop it, use control with action cancel on that node id.',
    ],
    [
      false,
      'This service does not keep this prompt alive. Use nodes or inspect only to check readiness or diagnose a problem, not to wait for exit. When finished, stop it with control (action cancel) on that node id.',
    ],
  ] as const)('preserves the launch instructions verbatim (finite: %s)', (finite, guidance) => {
    expect(backgroundStartedPrompt({ nodeId: 'c7', command: 'echo "hello"', finite })).toBe(
      `Started background work at node c7: $ echo "hello"\n${guidance}`,
    );
  });

  it('names no id when the work has no node', () => {
    expect(
      backgroundStartedPrompt({ nodeId: undefined, command: 'echo hi', finite: true }),
    ).toContain('Started background work: $ echo hi\n');
  });

  it.each([
    [true, 'To stop it, find its node with nodes and use control with action cancel.'],
    [false, 'When finished, find its node with nodes and stop it with control (action cancel).'],
  ] as const)('keeps the find-the-node wording without a node id (finite: %s)', (finite, tail) => {
    const text = backgroundStartedPrompt({ nodeId: undefined, command: 'echo hi', finite });

    expect(text.endsWith(tail)).toBe(true);
    expect(text).not.toContain('that node id');
  });

  it.each([true, false])(
    'never tells the model to find the node when it has an id (finite: %s)',
    (finite) => {
      const text = backgroundStartedPrompt({ nodeId: 'c7', command: 'echo hi', finite });

      expect(text).not.toContain('find its node');
      expect(text.endsWith('on that node id.')).toBe(true);
    },
  );
});
