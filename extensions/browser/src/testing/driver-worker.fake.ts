import { PlaywrightDriver } from '../driver/playwright-driver.service.js';
import { launchParamsFor, loopbackNetwork, policyGuard } from './real-browser.fake.js';

/**
 * Run as a child process by the crash test: it starts a real browser through the driver, tells its
 * parent the browser's process id, and then waits to be killed without a chance to clean up.
 */
async function main(): Promise<void> {
  const executablePath = process.argv[2] ?? '';
  const { launch } = await launchParamsFor({ executablePath, guard: policyGuard() });
  const browser = await new PlaywrightDriver(loopbackNetwork()).launch(launch);

  process.send?.({ pid: browser.processId });
  setInterval(() => undefined, 1000);
}

/** The file the crash test starts as a child process. */
export function workerPath(): string {
  return import.meta.filename;
}

// Started as the child's own program, it runs; imported by a test, it only names its path.
if (process.argv[1] === import.meta.filename) {
  await main();
}
