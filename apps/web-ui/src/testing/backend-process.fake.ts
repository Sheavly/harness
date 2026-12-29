import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { BackendProcess } from './backend-process.types.js';

const REPO = path.join(import.meta.dirname, '..', '..', '..', '..');
const BACKEND_DIR = path.join(REPO, 'apps', 'backend');
const SERVE = path.join(BACKEND_DIR, 'src', 'serve.ts');
const CLI = path.join(REPO, 'apps', 'sheavly', 'src', 'cli.ts');
const LISTENING = /→ listening on (\S+)/;
const START_TIMEOUT_MS = 40_000;

/** Node's arguments for a TypeScript entry of the repository, run from source as `npm run serve` does. */
const sourceArguments = (entry: string) => [
  '--conditions=@sheavly/source',
  '--import',
  'tsx',
  entry,
];

/** A folder only its owner may enter: where a server keeps its lock and its file. */
async function privateFolder(folder: string): Promise<string> {
  await mkdir(folder, { mode: 0o700 });
  await chmod(folder, 0o700);

  return folder;
}

/**
 * Test-only: the REAL backend (`serve.ts`) and the REAL `sheavly` command line, each as a child
 * process started by path, as a person starts them. A web UI test uses them so it reaches a backend
 * and a terminal without importing another app (an app may not): only a process boundary joins
 * them. Each test gets fresh temporary folders for `SHEAVLY_HOME` and `XDG_RUNTIME_DIR`, a made-up
 * token and port 0, so the real ones are never used; `stop` kills every child and removes the
 * folders. The child's own tsx settings are not inherited.
 */
export async function startBackendProcess(): Promise<BackendProcess> {
  const base = await mkdtemp(path.join(tmpdir(), 'web-ui-backend-'));
  const xdg = await privateFolder(path.join(base, 'xdg'));
  const project = await privateFolder(path.join(base, 'project'));

  const token = randomBytes(32).toString('base64url');
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: base,
    SHEAVLY_HOME: path.join(base, 'home'),
    XDG_RUNTIME_DIR: xdg,
    WORKSPACE_ROOT: project,
    SERVER_TOKEN: token,
    SERVER_PORT: '0',
  };
  const children: ChildProcess[] = [];
  const launch = (entry: string, args: readonly string[]) => {
    const child = spawn(process.execPath, [...sourceArguments(entry), ...args], {
      cwd: BACKEND_DIR,
      env,
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    children.push(child);

    return child;
  };

  const server = launch(SERVE, []);
  const url = await new Promise<string>((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => {
      reject(new Error(`the server did not listen in time:\n${out}`));
    }, START_TIMEOUT_MS);

    server.stdout?.on('data', (chunk: Buffer) => {
      out += chunk.toString();

      const found = LISTENING.exec(out)?.[1];

      if (found === undefined) return;

      clearTimeout(timer);
      resolve(found);
    });
    server.once('close', () => {
      clearTimeout(timer);
      reject(new Error(`the server ended before it listened:\n${out}`));
    });
  });

  return {
    url,
    token,
    runCommandLine: (args) =>
      new Promise((resolve) => {
        const child = launch(CLI, args);
        let out = '';

        child.stdin?.end();
        child.stdout?.on('data', (chunk: Buffer) => (out += chunk.toString()));
        child.once('close', () => {
          resolve(out);
        });
      }),
    stop: async () => {
      const ended = children.map(
        (child) =>
          new Promise<void>((resolve) => {
            if (child.exitCode === null) child.once('close', () => resolve());
            else resolve();
          }),
      );

      for (const child of children) child.kill('SIGKILL');

      await Promise.all(ended);
      await rm(base, { recursive: true, force: true });
    },
  };
}
