import { createAgentsExtension } from '@sheavly/agents/agents/agents.helper';
import { createAttachmentsExtension } from '@sheavly/attachments/attachments/attachments.helper';
import { createBrowserExtension } from '@sheavly/browser/browser/browser.helper';
import { AttachmentFitters } from '@sheavly/core/attachment/attachment-fitters.service';
import { MemoryAttachments } from '@sheavly/core/attachment/memory-attachments.service';
import { createCodingExtension } from '@sheavly/coding/extension/coding-extension.helper';
import { importConfinedFile } from '@sheavly/coding/files/file-import.helper';
import { CODING_RUN } from '@sheavly/coding/extension/coding-extension.utils';
import { ExtensionActions } from '@sheavly/extension/action/extension-actions.service';
import { ExtensionHost } from '@sheavly/extension/host/extension-host.service';
import { createHarness } from '@sheavly/host/host/host.helper';
import { runServices } from '@sheavly/host/run-services/run-services.helper';
import { runSession } from '@sheavly/loop/stream-agent/stream-agent.helper';
import { KeyedLocks } from '@sheavly/runtime/locks/keyed-locks.service';
import { sheavlyHome } from '@sheavly/storage/home/home.helper';
import { createImageScaleExtension } from '@sheavly/image-scale/image-scale/image-scale.helper';
import { createPdfExtension } from '@sheavly/pdf/pdf/pdf.helper';
import { createSpreadsheetExtension } from '@sheavly/spreadsheet/spreadsheet/spreadsheet.helper';
import { createTextFilesExtension } from '@sheavly/text-files/text-files/text-files.helper';
import { createWebExtension } from '@sheavly/web/web/web.helper';
import { createTavilySearchBackend } from '@sheavly/tools/web-search-backends/tavily-search.helper';
import { memoryShellStore } from '@sheavly/workspace/working-root/memory-shell.helper';
import type { AttachmentTypes } from '@sheavly/core/attachment/attachment-types.service';
import type { MergedContributions } from '@sheavly/extension/host/extension-host.types';
import { AttachmentTypesFailedAbort } from '../errors/attachment-types.errors.js';
import { SystemPromptFailedAbort } from '../errors/system-prompt.errors.js';
import { lateAttachmentAccess } from './attachment-access.helper.js';
import { runAttachmentTypes } from './attachment-types.helper.js';
import { routeEmission } from './extension-emit.helper.js';
import { liveSinkOf } from './extension-live.helper.js';
import { safeProblemReporter } from './extension-problems.helper.js';
import {
  presenceSinkOf,
  removeStoredExtensionViews,
  viewsSinkOf,
} from './extension-views.helper.js';
import type { BackendHarness, BackendHarnessOptions } from './harness.types.js';
import { resolveSettings } from './setting-layers.helper.js';
import { promptContribution } from './system-prompt.utils.js';

/**
 * What a backend run includes, chosen here and nowhere else: these extensions, composed by an
 * `ExtensionHost`. `browser` adds the `browser_*` tools, shared with sub-agents, over one real
 * browser for the session. `text-files` contributes the attachment type for text and data files (plain
 * text, Markdown, CSV, TSV, JSON, NDJSON), so such a file is accepted and read as text. `pdf`
 * contributes the one for PDF files, whose text is extracted in worker threads (the app's
 * process-wide `pdfReader`, else one of this run's own), and `spreadsheet` the one for Excel
 * workbooks (.xlsx), read in the same worker pool (`spreadsheetReader`). `attachments` adds `read_attachment` and `attach_file` to every run (it reads
 * the conversation's `attachmentStore` through the `attachments` run service, and imports files
 * through the folder `coding` confines the file tools to); `web` adds `web_fetch` and `web_search` (if enabled);
 * `agents` adds the task tools, `read_output`/`search_output` (with `outputs`), `start_agent` with
 * `control` and the history tools (with `logOf`, which the `history` run service reads);
 * `coding` adds the file tools,
 * `read_skill`, `run_command`, the AGENTS.md, skills, scratch and working-root hooks, then the
 * workspace's `.sheavly/` hooks if it is trusted. `coding` and `web` share their tools (and
 * `coding` its hooks) with sub-agents through `agents`. The packages provide the pieces and the
 * shared services, never the choice. Skills are instructions, like AGENTS.md, so workspace trust
 * doesn't gate them. The app passes only its own `instructions` and `baseInstructions`; the system
 * prompt is composed from what the extensions contribute (`coding` its guidance), which this gives
 * the host's `harness.systemPrompt` once they have activated, and a replacement base an extension
 * contributes next to an app `baseInstructions` fails the run, naming the extension. The app's
 * `omitInstructionSections` goes to `createHarness` and so to the host's system prompt only, which
 * drops the named sections (or the replacement) and fails the run for a name nothing contributed.
 * `coding`
 * opens the workspace and takes the `fileLocks` (default: this run's own), `workspaceRoot`, `scratchRoot` and `env`
 * given here, and reads the run like any extension, so the run returns its `workspace` from
 * `CODING_RUN`.
 *
 * An embedding app adds its own with `extensions`, after these, without editing any of them. Every
 * extension, built-in or not, reads the run's provider, instructions, sessions, main session,
 * tasks, approvals (to request only) and outputs from the run services (`runServices`). The values
 * of the settings extensions declare come from three layers, strongest first: the user's global
 * file and the profile's (`settingLayers`, read by the app), then the workspace's
 * `.sheavly/settings.json`, which this reads itself (see `resolveSettings`), then the manifest's
 * default. What the workspace's file asked for that did not apply is `ignoredSettings`.
 *
 * An extension that fails to activate stops the run here with its own error (a broken `.sheavly`
 * hook names its file and the reason), after the ones that activated before it are deactivated.
 * The extensions are deactivated when the main session ends. An untrusted `project` extension is
 * left out and named in `skippedExtensions`, as is one whose manifest requires a service the run
 * lacks (with the missing names); this backend declares no trust for `project` extensions yet.
 * An extension is held to its `sheavly.json`: a service it reads, or a tool, hook or work kind
 * it contributes, that the manifest does not declare fails that extension and not the others.
 * What an extension emits (`context.emit`) reaches its session through the host's sink wired
 * here: an event is published to the run feed, a notice queued for the model's next turn.
 */
export async function createBackendHarness(
  options: BackendHarnessOptions,
): Promise<BackendHarness> {
  const {
    trustStore,
    trustWorkspace = false,
    permissions,
    home,
    subAgentProvider,
    subAgentModels,
    webFetch = {},
    webSearch = { backend: createTavilySearchBackend() },
    summarizeWith,
    keepAgentHistory,
    logOf,
    shell = memoryShellStore(),
    outputs,
    attachmentStore = new MemoryAttachments(),
    onFileReadsProblem,
    onExtensionProblem,
    extensions = [],
    settingLayers = {},
    workspaceRoot,
    scratchRoot,
    env,
    fileLocks = new KeyedLocks(),
    pdfReader,
    spreadsheetReader,
    workerPool,
    maxIdleSubAgents,
    idleSubAgentTimeoutMs,
    ...harnessOptions
  } = options;
  // The run goes on without what a problem concerns, so a UI hears of it, never the run. Made
  // before everything that reports: a reporter that throws is warned about, never rethrown.
  const onProblem = safeProblemReporter(onExtensionProblem);
  const allExtensions = [
    createWebExtension({ webFetch, webSearch }),
    // A real browser for pages that need one, for every run. It starts on first use, asks before
    // the first visit to each site only when the user turned that on, and needs a Chrome or
    // Chromium that is already installed.
    createBrowserExtension({ onProblem }),
    createAgentsExtension({ subAgentProvider, subAgentModels, summarizeWith, keepAgentHistory }),
    // For every run, coding or not. The folder it may import from is the one coding confines the
    // file tools to, read when the tool runs (coding has activated by then).
    createAttachmentsExtension({
      importFile: (request) => {
        const { workspace: opened, workingRoots: roots } = host.service(CODING_RUN);

        return importConfinedFile({ workspace: opened, workingRoots: roots, ...request });
      },
    }),
    // The text and data formats (plain text, Markdown, CSV, TSV, JSON, NDJSON), for every run.
    createTextFilesExtension(),
    // PDF files, for every run: their text is extracted in worker threads. A served backend passes
    // its one process-wide reader (so all runs share its few workers and cache, and the backend
    // closes it); with none the extension makes its own for this run and closes it with the run.
    createPdfExtension({ reader: pdfReader }),
    // Excel workbooks (.xlsx), for every run: read in worker threads too, over the same shared pool
    // as the PDFs when the backend passes its reader (so the bound on workers is one for both).
    createSpreadsheetExtension({ reader: spreadsheetReader }),
    // The scaler for an image past what the model in use takes, for every run, in the same shared
    // pool when the backend passes it (so the bound on workers is one for every format).
    createImageScaleExtension({ pool: workerPool }),
    createCodingExtension({
      workspaceRoot,
      scratchRoot,
      env,
      fileLocks,
      permissions,
      home,
      trustStore,
      trustWorkspace,
      shell,
      onFileReadsProblem,
    }),
    ...extensions,
  ];
  // Before the harness, host and sessions exist (the placement and the profile's models are already
  // decided, no session or lock yet): the values the host is built with come from here.
  const layered = await resolveSettings({
    extensions: allExtensions,
    layers: settingLayers,
    workspaceRoot: workspaceRoot ?? process.cwd(),
    home: sheavlyHome(env),
    trustStore,
    trustWorkspace,
  });
  const harness = createHarness(harnessOptions);
  const { sessions } = harness;

  // Before any extension activates: what a reopened conversation stored of them is no one's now.
  removeStoredExtensionViews({ harness, channels: harnessOptions.channels });

  const attachmentAccess = lateAttachmentAccess(attachmentStore);
  // Made before the host's services: `runServices` starts the timer behind the idle limit of the
  // sub-agents, which only this signal stops. Every path below that ends the run aborts it, and so
  // does a failure to build the host, since the timer would otherwise outlive a registry that was
  // never handed out.
  const lifetime = new AbortController();
  // Annotated: `attachments`' importer reads the host, which is made from the extensions.
  let host: ExtensionHost;

  try {
    host = new ExtensionHost({
      extensions: allExtensions,
      services: runServices({
        harness,
        outputs,
        runSession,
        attachmentAccess: attachmentAccess.access,
        historyAccess: logOf && { logOf },
        maxIdleSubAgents,
        idleSubAgentTimeoutMs,
        signal: lifetime.signal,
      }),
      settings: layered.values,
      settingSources: layered.sources,
      // The sink is the host's option, not a run service, and no scoped service hands out `publish`,
      // `queueNotice` or `subscribeRun`, so an extension emits only through its own declared
      // capability, never under another's name.
      emit: (emission) => routeEmission({ sessions, main: harness.mainSession.id, emission }),
      // Like `emit`, the host's option and no service: an extension shows views only through its
      // own `context.ui`, which stamps its name as the owner. A harness that keeps no channels has
      // no registry, and `context.ui` then refuses with `no-sink`.
      views: viewsSinkOf(harness),
      // Also the host's option and no service: an extension reads which UIs are attached only
      // through `context.ui`, which is held to its manifest, and never holds the registry. What a
      // listener of its own throws or rejects with goes to the run's problem reporter.
      presence: presenceSinkOf({ harness, report: onProblem }),
      // Likewise the host's option: an extension pushes frames only through its own `context.live`,
      // held to the streams its manifest declares. The hub keeps the newest unread frame of a
      // stream for each follower and stores none.
      live: liveSinkOf({ harness, report: onProblem }),
    });
  } catch (caughtError) {
    lifetime.abort(caughtError);
    throw caughtError;
  }

  // Stops the extensions once, however many times it is asked: the conversation's close asks (its
  // main session stays open for a reopen), and so does the main session ending.
  let stopped: Promise<void> | undefined;
  const shutdown = () =>
    (stopped ??= (async () => {
      lifetime.abort();
      await closeExtensions({ host, onProblem });
    })());

  // Before activating: a session that ends while the extensions activate closes them too.
  sessions.subscribe((update) => {
    if (update.type !== 'session_ended' || update.session.id !== harness.mainSession.id) return;

    shutdown().catch(onProblem);
  });

  const { contributions, active, settings, failed, skipped, lateDeactivationErrors } = await host
    .activate({ signal: lifetime.signal })
    .catch(async (caughtError: unknown) => {
      // The host stopped what had activated; its deactivate errors are told, the cause is thrown.
      lifetime.abort(caughtError);
      await closeExtensions({ host, onProblem });
      throw caughtError;
    });

  for (const lateError of lateDeactivationErrors) onProblem(lateError);

  if (failed[0]) {
    // What activated before the failure is stopped now: nothing else will, the run never starts.
    lifetime.abort(failed[0]);
    await closeExtensions({ host, onProblem });

    // Any further failure is told; the first is the run's own error, not a wrapper around it:
    // what failed is what the user must fix.
    for (const further of failed.slice(1)) onProblem(further);
    throw failed[0].cause;
  }

  // The run's attachment types, once: the core's images and what the extensions contributed. One
  // that cannot join stops the run here, naming its extension, never on the first upload.
  const attachmentTypes = await attachmentTypesOrClose({
    contributed: contributions.attachmentTypes,
    lifetime,
    host,
    onProblem,
  });

  attachmentAccess.setTypes(attachmentTypes);

  // The run's fitters, from the same merge: they make an image past the model's limit fit.
  const attachmentFitters = new AttachmentFitters(contributions.attachmentFitters);

  try {
    // Refused loudly (naming the extension) when an extension replaces the base and the app passed
    // its own: the run never starts, like any extension that failed.
    harness.systemPrompt.contribute(promptContribution(contributions));
  } catch (caughtError) {
    // Extensions read `signal.reason`: the error names the app's omitted name and every section
    // name, so they get a generic reason and only the caller gets the error itself.
    lifetime.abort(new SystemPromptFailedAbort());
    await closeExtensions({ host, onProblem });
    throw caughtError;
  }

  const { workspace, workingRoots, skills, projectHooks, projectTrust } = host.service(CODING_RUN);

  return {
    ...harness,
    // A getter, like the one the spread just read once: sub-agents and the `INSTRUCTIONS` view read
    // the live text, so this must too, and a plain string copied here would be a second source.
    get instructions() {
      return harness.systemPrompt.text;
    },
    workspace,
    fileLocks,
    workingRoots,
    attachmentTypes,
    attachmentFitters,
    attachmentStore,
    // Only what activated and what its manifest declared: the host checked both before the merge.
    actions: new ExtensionActions({ actions: contributions.actions, active }),
    tools: [...contributions.tools],
    hooks: [...contributions.hooks],
    workKinds: [...contributions.workKinds],
    shutdown,
    settings: [...settings],
    ignoredSettings: layered.ignored,
    ignoredSettingsMore: layered.ignoredMore,
    skippedExtensions: [...skipped],
    skills,
    projectHooks: [...projectHooks],
    projectTrust,
  };
}

/**
 * The run's `AttachmentTypes` from what the extensions contributed. When one cannot join, the
 * run's extensions are stopped like for any failed start (they read only a generic reason from
 * their `signal`) and the error naming the extension is thrown.
 */
async function attachmentTypesOrClose(params: {
  contributed: MergedContributions['attachmentTypes'];
  lifetime: AbortController;
  host: ExtensionHost;
  onProblem: (caughtError: unknown) => void;
}): Promise<AttachmentTypes> {
  const { contributed, lifetime, host, onProblem } = params;

  try {
    return runAttachmentTypes(contributed);
  } catch (caughtError) {
    lifetime.abort(new AttachmentTypesFailedAbort());
    await closeExtensions({ host, onProblem });
    throw caughtError;
  }
}

/** Deactivates the run's extensions (once) and tells `onProblem` of each `deactivate` that threw. */
async function closeExtensions(params: {
  host: ExtensionHost;
  onProblem: (caughtError: unknown) => void;
}): Promise<void> {
  const { host, onProblem } = params;

  for (const caughtError of await host.deactivate()) onProblem(caughtError);
}
