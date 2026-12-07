import { isolatedGitEnv } from '@sheavly/runtime/testing/git-env.fake';
import { ProcessRunner } from '../process/process.service.js';

/**
 * Test-only: a runner built from the test's own environment, as an app builds one from its own,
 * but without any `GIT_*` variable: a hook or a rebase running the tests exports `GIT_DIR`, and a
 * command a test runs would act on that repository instead of its temporary one.
 */
export function testProcesses(): ProcessRunner {
  return new ProcessRunner({ env: isolatedGitEnv(process.env) });
}
