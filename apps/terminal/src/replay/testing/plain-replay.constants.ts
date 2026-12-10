/**
 * Test-only: the lines replay writes for the fixture conversation (`conversationChannels`) when it
 * draws no view, as the base code wrote them, pinned. The first is the reply after which the
 * views of a test are written.
 */
export const PLAIN_REPLAY_LINES: readonly string[] = [
  'Looking.',
  '⏺ Step 2  $ step 2',
  '    ✓ 2 chars · 0.3s',
  '',
  '⏺ Step 3',
  '    ↻ running in background as t3',
  '',
  '  ◆ sub-agent "Helper" [a2] started · depth 2 · parent a1 · main a1',
  '    ◇ "Helper" [a2] status: Searching the repo',
  '    ◇ "Helper" [a2] status: Wrapping up',
  '  ◆ sub-agent "Helper" [a2] completed',
  '',
  '⏺ Step 4  $ step 4',
  '    ↻ running in background as t4',
  '  ⬡ [someone.sync] "Syncing" running · text: syncing',
  '  ⬡ [someone.sync] "Syncing" running · text: all synced',
  '  ⬡ [someone.sync] "Syncing" completed · text: all synced',
  '',
  '⏺ Step 5  $ step 5',
  '    ⚠ the result of run_command was too large to store, so it is not shown',
  '',
  '⏺ Step 6',
  '    ✗ permission denied · 0.0s',
  'Done.[completed · 1 events · reasoning items kept: 0]',
  'Trying.',
  '✗ Model run failed: model fell over',
  '[failed · 2 events · reasoning items kept: 0]',
];
