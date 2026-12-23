import { spawn } from 'node:child_process';
import { ProcessInterruptedError } from '../errors/process.errors.js';
import { KILL_GRACE_MS, MAX_OUTPUT_CHARS, SECRET_ENV } from './process.constants.js';
import { gracefulStop, signalGroup } from './graceful-stop.helper.js';
import { OutputBuffer } from '@sheavly/runtime/output/output.service';
import { connectStreams } from './process-streams.helper.js';
import { runScript } from './script.helper.js';
import { withDeadline } from './deadline.helper.js';
import type { Environment } from '@sheavly/core/environment/environment.types';
import type { ProcessParams, ProcessResult, ScriptParams } from './process.types.js';

/**
 * Runs commands, each in its own process group, starting from the environment the host passed in
 * with secrets scrubbed, and keeps track of the groups still running. If the harness exits while some are (e.g. a forced second
 * Ctrl+C), they're killed rather than left orphaned. The coding extension makes one per run; a
 * test makes its own, so its groups and exit hook never reach another test.
 */
export class ProcessRunner {
  /** What every command starts from, secrets removed. */
  readonly #baseEnv: Record<string, string>;

  constructor(params: { env: Environment }) {
    this.#baseEnv = Object.fromEntries(
      Object.entries(params.env).filter(
        (entry): entry is [string, string] => entry[1] !== undefined && !SECRET_ENV.test(entry[0]),
      ),
    );
  }

  /** Process groups this runner started that are still running. */
  readonly #live = new Set<number>();
  readonly #onExit = () => {
    // At exit there is no caller left to tell: an orphaned group fails the exit loudly.
    // SIGKILL: an exit hook is synchronous, so it cannot wait out a grace period.
    const failed = [...this.#live]
      .map((pid) => signalGroup({ pid, signal: 'SIGKILL' }))
      .find(Boolean);

    if (failed) throw failed;
  };

  /** Groups still running: empty once every command it started has exited. */
  get running(): number {
    return this.#live.size;
  }

  /** Tracks `pid` until it exits; the exit hook is installed only while something runs. */
  #track(pid: number): void {
    if (this.#live.size === 0) process.once('exit', this.#onExit);
    this.#live.add(pid);
  }

  #untrack(pid: number): void {
    if (!this.#live.delete(pid) || this.#live.size > 0) return;
    process.removeListener('exit', this.#onExit);
  }

  /**
   * Runs a line of commands joined by `|`, `&&`, `||` and `;` as a shell would, without one: each
   * command is its own process group, started from the same scrubbed environment as `run`. See
   * `runScript` for what a pipe, the timeout and a failure mean.
   */
  runScript(script: ScriptParams): Promise<ProcessResult> {
    return runScript({ run: (params) => this.run(params), script });
  }

  /**
   * Runs a process in its own group with secrets scrubbed from its env. Aborting `signal`
   * (or hitting the timeout) kills the whole group, including anything it started.
   */
  run(params: ProcessParams): Promise<ProcessResult> {
    const { file, args, input, stdoutTo, ...options } = params;

    return new Promise((resolve, reject) => {
      // Inside the executor: an invalid `timeoutMs` makes this throw, and that must reject.
      const deadline = withDeadline({ signal: options.signal, timeoutMs: options.timeoutMs });

      if (deadline.signal.aborted) {
        reject(new ProcessInterruptedError());

        return;
      }

      const child = spawn(file, args, {
        cwd: options.cwd,
        shell: options.shell,
        env: { ...this.#baseEnv, ...options.env },
        stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        detached: true, // own process group, so we can kill everything it started
      });

      if (child.pid) this.#track(child.pid);

      const output = new OutputBuffer({ maxChars: MAX_OUTPUT_CHARS });
      const append = (text: string) => {
        output.push(text);
        options.onOutput?.(text);
      };

      const stopper = gracefulStop({
        pid: child.pid,
        graceMs: options.killGraceMs ?? KILL_GRACE_MS,
        onFailure: reject,
      });
      const kill = stopper.stop;

      const streams = connectStreams({
        child,
        input,
        stdoutTo,
        onChunk: append,
        onReaderGone: kill,
      });

      // The deadline's signal also fires on a timeout, so one listener covers cancel and timeout.
      deadline.signal.addEventListener('abort', kill, { once: true });

      const cleanup = () => {
        deadline.signal.removeEventListener('abort', kill);
        stopper.dispose();
        streams.disconnect();
        if (child.pid) this.#untrack(child.pid);
      };

      let finished = false;
      const finish = (exitCode: number | null) => {
        if (finished) return;
        finished = true;

        // A command that ended after a stop may leave group members that ignored SIGTERM.
        const failed = stopper.sweep();

        cleanup();

        if (failed) {
          reject(failed);

          return;
        }

        resolve({ exitCode, output: output.text, timedOut: deadline.timedOut() });
      };

      child.on('error', (error) => {
        cleanup();
        reject(error);
      });
      // `close` waits for the output pipes; after a stop they can stay open, so settle anyway.
      child.on('exit', (exitCode) => {
        stopper.drainAfterExit(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish(exitCode);
        });
      });
      child.on('close', finish);
    });
  }
}
