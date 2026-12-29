/** A real backend a test started as a process, and the real command line pointed at it. */
export type BackendProcess = {
  /** Where the server listens, on loopback. */
  url: string;
  /** Its token: the test's own, given to the gateway and to nobody else. */
  token: string;
  /** Runs `sheavly <args>` against this server and resolves with what it printed once it ends. */
  runCommandLine: (args: readonly string[]) => Promise<string>;
  /** Kills every process started and removes the folders. */
  stop: () => Promise<void>;
};
