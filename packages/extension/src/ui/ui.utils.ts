import type { ViewOwner, ViewHeader } from '@sheavly/protocol/views/views.types';
import { isRecord } from '@sheavly/protocol/view/view-bounds.utils';
import type { ViewsRefusal } from '@sheavly/runtime/views/views.types';
import { ExtensionUiError } from '../errors/ui.errors.js';
import type { ExtensionManifest } from '../manifest/manifest.types.js';
import {
  BUDGET_REFUSAL_CODES,
  DEFAULT_NOTIFY_TTL_MS,
  NOTIFY_FIELD_NAMES,
  NOTIFY_KEY_PREFIX,
  UNDECLARED_ISSUE_CODES,
} from './ui.constants.js';
import type {
  AuthoredOp,
  ExtensionViewsSink,
  UiCapability,
  UiFailure,
  UiIssue,
  UiPolicy,
  ViewHandle,
} from './ui.types.js';
import { checkedHeader, unknownFieldIssues } from './ui-header.utils.js';
import { checkedComponent, checkedOp, copiedCall } from './ui-pipeline.utils.js';

/** Where the capability is in its life: it starts idle, is armed once, and is disarmed for good. */
type State = 'idle' | 'armed' | 'disarmed';

/** What the checks hold the extension's views to, read once from its (frozen) manifest. */
function policyOf(params: {
  manifest: ExtensionManifest;
  sink: ExtensionViewsSink | undefined;
}): UiPolicy {
  const { manifest, sink } = params;
  const extension = manifest.name;

  return {
    extension,
    kinds: new Set(manifest.ui.views),
    surfaces: new Set(manifest.ui.surfaces),
    actions: new Set(manifest.serves.actions),
    streams: new Set(manifest.ui.streams),
    proposed: new Set(manifest.ui.proposed),
    ownsNode: (node) => sink?.ownsNode({ extension, node }) ?? false,
  };
}

/** What a refusal of the registry is, as a failure: a spent budget, a closed channel, or a wrong change. */
function failureOfRefusal(refusal: ViewsRefusal): UiFailure {
  if (BUDGET_REFUSAL_CODES.includes(refusal.code)) return 'budget-exceeded';

  return refusal.code === 'channel_closed' ? 'no-sink' : 'invalid-view';
}

/** The issues of a registry refusal: the bound each of its issues broke, else its own code and path. */
function issuesOfRefusal(refusal: ViewsRefusal): UiIssue[] {
  return refusal.issues && refusal.issues.length > 0
    ? refusal.issues.map(({ path, code }) => ({ path, code }))
    : [{ path: refusal.path, code: refusal.code }];
}

/**
 * The `context.ui` of one extension (spec §10.4, §10.5), held to its manifest. Nothing can be put
 * until `arm` is called (the host does it after `activate` returned and its contributions passed
 * the manifest check) and nothing after `disarm`. Every call first takes one plain copy of what
 * the author passed (a single read of the author's object, `copiedCall`) and reads only the copy
 * after that; then it runs the pipeline of
 * `checkedComponent` and `checkedOp` synchronously and only then hands the registry the change,
 * with the extension's own name as the owner: no call carries an owner, so none can name the
 * harness or another extension. A refusal, the registry's included, throws an `ExtensionUiError`
 * whose issues are paths and codes. Without a `sink` (a harness that keeps no views) a call throws
 * `no-sink`, as an `emit` does without a sink.
 */
export function createUi(params: {
  manifest: ExtensionManifest;
  sink: ExtensionViewsSink | undefined;
}): UiCapability {
  const { manifest, sink } = params;
  const extension = manifest.name;
  const owner: ViewOwner = { by: 'extension', extension };
  const policy = policyOf({ manifest, sink });
  let state: State = 'idle';
  let notices = 0;

  /** The sink while the capability is usable, else the refusal that says why not. */
  function ready(): ExtensionViewsSink {
    if (state === 'idle') throw new ExtensionUiError({ extension, failure: 'not-activated' });

    if (state === 'disarmed') throw new ExtensionUiError({ extension, failure: 'deactivated' });

    if (sink === undefined) throw new ExtensionUiError({ extension, failure: 'no-sink' });

    return sink;
  }

  /** The error for issues the checks found: an undeclared use, or a view that is wrong. */
  function refusedFor(issues: readonly UiIssue[]): ExtensionUiError {
    const undeclared = issues.some(({ code }) => UNDECLARED_ISSUE_CODES.includes(code));

    return new ExtensionUiError({
      extension,
      failure: undeclared ? 'undeclared' : 'invalid-view',
      issues,
    });
  }

  /** The error for what the registry refused, after the pipeline accepted it. */
  function refusedByRegistry(refusal: ViewsRefusal): ExtensionUiError {
    return new ExtensionUiError({
      extension,
      failure: failureOfRefusal(refusal),
      issues: issuesOfRefusal(refusal),
    });
  }

  function putChecked(params: { header: ViewHeader; view: unknown }): void {
    const target = ready();
    const checked = checkedComponent({ authored: params.view, policy, root: 'root' });

    if (!checked.ok) throw refusedFor(checked.issues);

    const result = target.registry.put({ ...params.header, root: checked.value });

    if (!result.ok) throw refusedByRegistry(result.refusal);
  }

  function patchChecked(params: { key: string; op: AuthoredOp }): void {
    const target = ready();
    const member = params.op.op === 'replace' ? 'with' : 'items';
    const taken = copiedCall({ authored: params.op, field: member, at: member });

    if (!taken.ok) throw refusedFor(taken.issues);

    // From here only the copy is read: the author's object is not touched again.
    const checked = checkedOp({ op: taken.value, policy });

    if (!checked.ok) throw refusedFor(checked.issues);

    const result = target.registry.patch({ owner, key: params.key, ops: [checked.value] });

    if (!result.ok) throw refusedByRegistry(result.refusal);
  }

  function handleFor(header: ViewHeader): ViewHandle {
    const { key } = header;

    return Object.freeze({
      replace: (id, component) => patchChecked({ key, op: { op: 'replace', id, with: component } }),
      append: (id, items) => patchChecked({ key, op: { op: 'append', id, items } }),
      remove: (id) => patchChecked({ key, op: { op: 'remove', id } }),
      put: (view) => putChecked({ header, view }),
      close: () => {
        const result = ready().registry.remove({ owner, key });

        // Closing a view that is already gone (closed, or expired) is not an error.
        if (!result.ok && result.refusal.code !== 'unknown_view') {
          throw refusedByRegistry(result.refusal);
        }
      },
    });
  }

  /** Checks the header of a put, then the view, and writes it: the header, for the handle to keep. */
  function show(params: { fields: unknown; view: unknown }): ViewHeader {
    ready();

    const header = checkedHeader({ put: params.fields, policy });

    if (!header.ok) throw refusedFor(header.issues);

    putChecked({ header: header.header, view: params.view });

    return header.header;
  }

  return {
    ui: {
      put: (put) => {
        ready();

        // The one read of the author's params: all that follows reads the copy.
        const taken = copiedCall({ authored: put, field: 'view', at: 'root' });

        if (!taken.ok) throw refusedFor(taken.issues);

        const fields = taken.value;

        return handleFor(show({ fields, view: isRecord(fields) ? fields.view : undefined }));
      },
      notify: (notice) => {
        ready();

        const taken = copiedCall({ authored: notice });

        if (!taken.ok) throw refusedFor(taken.issues);

        const fields: Record<string, unknown> = isRecord(taken.value) ? taken.value : {};
        const strays = unknownFieldIssues({ params: fields, allowed: NOTIFY_FIELD_NAMES });

        if (strays.length > 0) throw refusedFor(strays);

        const { title, body, tone, ttl } = fields;

        notices += 1;
        show({
          fields: {
            key: `${NOTIFY_KEY_PREFIX}${String(notices)}`,
            surface: 'notification',
            title,
            ttl: ttl ?? DEFAULT_NOTIFY_TTL_MS,
          },
          view: { type: 'text', content: body ?? title, ...(tone !== undefined && { tone }) },
        });
      },
    },
    arm: () => {
      if (state === 'idle') state = 'armed';
    },
    disarm: () => {
      const wasArmed = state === 'armed';

      state = 'disarmed';

      // Only an extension that could put has views to remove; the sink may be absent.
      if (wasArmed) sink?.registry.removeOwner(owner);
    },
  };
}
