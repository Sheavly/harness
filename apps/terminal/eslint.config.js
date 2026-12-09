import { defineConfig } from 'eslint/config';
import {
  baseConfig,
  connectBackendConfinement,
  replayConfinement,
  safeTextConfinement,
  transcriptFeedConfinement,
  viewsFeedConfinement,
} from '@sheavly/eslint-config';

export default defineConfig([
  // An app: baseConfig lets its source read env, print and use the terminal (it is in apps/).
  ...baseConfig({
    tsconfigRootDir: import.meta.dirname,
    // The CLI entry points: files without a kind.
    entryFiles: [
      'src/chat.ts',
      'src/demo.ts',
      'src/follow.ts',
      'src/replay.ts',
      'src/workbook/workbook.ts',
    ],
  }),
  // Ctrl+C is `interruptOnCtrlC`'s: no entry point or helper listens for SIGINT itself.
  {
    files: ['src/**/*.ts', 'src/**/*.tsx'],
    ignores: ['src/**/__tests__/**'],
    rules: { 'harness/no-adhoc-ctrl-c': 'error' },
  },
  // The one place the listener is installed.
  {
    files: ['src/interrupt/interrupt.helper.ts'],
    rules: { 'harness/no-adhoc-ctrl-c': 'off' },
  },
  // The workbook is a developer tool: it records each run (channels, events, transcript, results)
  // and prepares a scratch workspace in its own folder. None of it is the user's data, which is
  // `@sheavly/storage`'s (`harness/no-direct-file-writes`).
  {
    files: [
      'src/workbook/recorder.service.ts',
      'src/workbook/store.service.ts',
      'src/workbook/check.helper.ts',
    ],
    rules: { 'harness/no-direct-file-writes': 'off' },
  },
  // The attachment reader calls `fs.open` with `O_RDONLY` only, to check and read one open handle
  // (`open` is on the rule's list because it can write; this one never does). The chat's `/attach`
  // and the workbook's prompts both read their files through it.
  {
    files: ['src/attachments/bounded-file.helper.ts'],
    rules: { 'harness/no-direct-file-writes': 'off' },
  },
  // The chat and the TUI use only the API. Two developer tools read stored data with no server:
  // replay reads a conversation's channels and a run's log of them (`npm run replay`), and the workbook keeps its own
  // recorded runs in `DocumentFile`s (`harness/no-stored-data-access`). Both folders are exempt
  // whole, so a file added later is too: new code there must not read stored data it does not need.
  {
    files: ['src/replay/**', 'src/workbook/**'],
    rules: { 'harness/no-stored-data-access': 'off' },
  },
  // The code that starts the terminal's own backend never reads the discovery file or takes the
  // lock, so a development terminal cannot attach to a stable server.
  connectBackendConfinement,
  // The chat and the TUI read the transcript feed, never the stream: the terminal has no
  // reader of the old stream, and none may be added.
  transcriptFeedConfinement,
  // Views reach the screens through the UI runtime over the views feed: only the conversation
  // that exposes the watch imports the client's `watchViews`.
  ...viewsFeedConfinement,
  // Every string a view draws is `SafeText`: the cast and `trustedSafeText` stay in the producer
  // (and `codeRows`), a view draws in Ink's `<Text>` only from a short list, and no view reads input.
  ...safeTextConfinement,
  // Replay reads stored channels and nothing else: no network, process, backend or model. Last,
  // so no block above or after can weaken it.
  replayConfinement,
]);
