# Node kinds an extension contributes

An extension can add a kind of node: it declares the kind, contributes its wire shape and its entry
types, starts nodes of it, sets what they show, and writes entries on their channels. **Built:**
declaring and recording a kind and its entry types (`nodeKinds` and `entries` in `activate`,
`emits.entries` in the manifest); starting a node of the kind through the background-task scope;
setting the node's title, status text, `data` and `text` (`setNode`); writing entries on its own
channel (`emit.entry`); the quota of a node; the node and its channel on the wire. **Not built:**
a `byte` cursor kind takes no entries (see "Cursors"), and the loop and the task tools do not read
a node's fields yet (see "What a kind sets"). The wire model
([wire-model.md](../../protocol/docs/wire-model.md)) has nodes of three built-in kinds, `agent`,
`command` and `service`, and lets an extension add kinds of its own. This page says how. It is built
on what an extension already has: declared work kinds, the `emits` mechanism for events, the
scoped `background-tasks` service with its grants, and the trust gate on project code.

## What a kind is

A node kind is a **kind of work an extension starts**, seen on the wire. Today an extension
declares a kind of background work in its manifest's `workKinds` and starts it through the
`background-tasks` service with `startWork`. In the wire model that work is a node (the registry
of #423), and its kind is the work kind's name: `<extension>.<name>`, like `notes.sync`. A kind of
work and the node it appears as are the same thing, so the kind is not named twice. What is new is
described below, and it is more than one key: a kind is declared in the manifest's `workKinds`,
contributed with its wire shape in `activate`, and its channel entry types are listed in `emits`.
A work kind's `completion` (`finite` or `service`) decides the node's built-in behaviour: a
`finite` kind can be awaited and ends in a terminal state, a `service` kind is never awaited and
may outlive a run, as a `command` and a `service` node do today.

This keeps every node owned by a process the extension started, which is what lets the host cancel
it, mark it `lost` after a restart and hold it to the extension's grants. A node that is not work
(a pure view, say) is out of scope.

## Declaring and registering a kind

- **The manifest** already lists the kind in `workKinds`, and the host's existing check holds: a
  kind the manifest does not declare fails the activation, and a wildcard entry (`"notes.*"`)
  declares kinds not known in advance. **Enforced now:** the manifest's namespace check applies to
  `workKinds` as it does to `settings`, `emits.events` and `serves.actions`, so a work kind, and a
  wildcard's prefix, outside the extension's own `<extension>.` namespace is refused. Without it a
  kind could be named in another extension's namespace or as a built-in. The manifest also
  checks the shape: a work kind is named as a node kind is, `<extension>.<name>` with each part
  lower-case words joined by hyphens, and a wildcard's prefix is `<extension>.` followed by such
  words each ending in a dot, so a kind that passes the manifest can become a node kind. The
  manifest also
  refuses an extension named `agent`, `command`, `service`, `tree` or `usage` (the protocol's
  `RESERVED_EXTENSION_NAMES`): the wire schemas refuse a node kind or a tree event under those
  names, so such an extension would otherwise validate and then have every kind and event refused.
- **`activate` contributes its wire shape**, beside `events` and `notices`:
  `nodeKinds: [{ kind, version, schema, cursor? }]`. `schema` is the extension's zod schema for
  the node's `data` (anything without a `safeParse` function is refused), `version` is a positive
  safe integer, the version of that shape, as for `events`,
  and `cursor` is `sequence` (the default) or `byte`, the protocol's two cursor kinds, the latter
  only for a kind that streams.
  **Enforced now:** the host checks that each `kind` is declared in `workKinds` (exactly, or
  covered by a wildcard entry), is in the extension's own namespace and is contributed once, and
  records the names, versions and cursors then, as it does for events, so a contribution whose
  name, `version`, `cursor` or `schema` (by identity) changes after the check fails the extension
  (`ExtensionContributionChangedError`). Two
  extensions cannot bring one kind, because each is in its own namespace; a repeat collides
  (`ContributionCollisionError`, naming both owners).
- **Entry types on the node's channel** are declared the same way events are: listed in the
  manifest's `emits` (`emits.entries`, names in the extension's namespace) and contributed with
  `entries: [{ type, version, schema }]`. An entry type is namespaced like the kind. **Enforced
  now:** the manifest checks `emits.entries` as it checks `emits.events`, and the host checks and
  records each contributed `type` as it does a kind.
- **No registry is held.** The extension never touches the node registry (#102;
  `harness/extension-no-runtime-registries`). It starts a node through the scoped service and sets
  what the node shows through the same scope; the host owns the node.

## Starting a node

**Built.** An extension starts a node of its kind through the scoped `background-tasks` service
(`BACKGROUND_TASKS`), the same `start` it uses for any work, with `nodeKind` named in the work
definition. There is no new service and no new grant: `task:start` starts it, `task:read` reads it
and `task:cancel` cancels it, over the tasks this scope started.

```ts
// manifest: "grants": ["task:start", "task:cancel"], "workKinds": ["notes.sync"]
// activate returns:
//   nodeKinds: [{ kind: 'notes.sync', version: 1, schema }],
//   workKinds: [{ name: 'notes.sync', description: 'Syncs', completion: 'finite' }]
tasks.start({ ...finiteWork({ command, description, sessionId, run }), nodeKind: 'notes.sync' });
```

- **What is checked, before anything starts.** The scope looks the name up in what the host
  recorded when it checked `activate` (never in the object the extension still holds). The name
  must be a node kind the extension contributed **and** a work kind of the same name it
  contributed, because the work kind's `completion` decides the node's behaviour. Anything else is
  refused with `NodeKindNotContributedError`: another extension's kind, a built-in name (`agent`,
  `command`, `service`), a kind the manifest only declares, a node kind with no work kind of its
  name, a malformed name, and any start while `activate` runs or after the extension stopped. A
  `project` extension that is skipped as untrusted contributes and records nothing, so it can start
  none.
- **What the host sets.** The node's `kind` is the recorded name and nothing the caller passes; its
  `completion` (`finite`: held open for, grouped and awaited; `service`: never awaited, may
  outlive a run) comes from the recorded work kind, so a `backgroundKind` in the work decides
  nothing. The id, parent (the session's node), state, times and the call that spawned it are the
  host's, and the title is the work's `description`. Such a node takes no session's agent node and
  has no output: `output:read` stays what it is for commands.
- **Lifecycle.** The one lifecycle: `running`, then `completed`, `failed` or `cancelled` as the
  work ends. It counts against the node limit like any node, and a start past it is refused with
  the registry's `NodeError` (`too_many_nodes`).
- **Cancel.** The work's `run` gets an `AbortSignal` and must stop when it aborts: that is the
  cancel handler, the same one a command has. The owner extension cancels with `task:cancel`
  (`BackgroundTaskScope.cancel`), and the user's cancel of the node reaches the same task. Another
  extension's node reads as unknown to `task:read` and `task:cancel`.
- **Disarming does not cancel.** Stopping the extension (disarming its scopes) refuses new calls
  and does not cancel the nodes it started: they stay `running` until their work ends or something
  cancels them (a cancel of the session's tasks, the user, or the end of the run).
- **The shape on the wire.** The node carries the `version` the kind was contributed with (the
  host's record, never the work's) and the cursor kind recorded with it, which decides how its
  channel is numbered (see "Cursors"). The caller's work cannot set either: a `nodeShape` it passes
  is dropped.
- **Finding the node.** `tasks.nodeOf(task.id)` (`task:read`, owned tasks only) names the node a
  task is, the id `setNode` and `emit.entry` take.

## What a kind sets, and what the host owns

Every node has the common fields: id, parent, kind, title, state, times, and the link to the
tool call that spawned it. The host owns the id, parent, state, times and link. The extension
sets, through its node scope (`tasks.setNode`, the grant `task:start`), the **title**, a **status
text**, a plain-text **`text`** fallback and a kind-specific **`data`**, each only when given; a
field it leaves out stays as it was, and a refused field leaves every field as it was.

```ts
const node = tasks.nodeOf(task.id);
tasks.setNode({
  node,
  title: 'Syncing notes',
  status: 'half way',
  data: { done: 5 },
  text: 'Half done',
});
emit.entry({ node, type: 'notes.progress', data: { done: 5 }, text: 'Five notes done' });
```

- **`data`** is JSON the schema recorded for the node's kind checked, at most
  `MAX_EXTENSION_DATA_BYTES` (16384) bytes serialized, as for `extension_event`. **`text`** is 1 to
  `MAX_EXTENSION_TEXT_CHARS` (2000) characters of text; it is not made plain, so a front end
  escapes it. Both are checked at each set, and a failure is an `ExtensionEmitError` naming the
  issue paths and never the values. Until the extension sets a `text`, the node's title stands in
  for it on the wire, since the protocol requires one.
- **The node's wire form.** Besides the common fields the node has `version`, `data` (`{}` until
  set) and `text`. The tree channel carries each change as `node_updated`. An entry of the tree
  holds at most 16,384 characters of JSON, and the tree always carries the node whole: a `setNode`
  whose title, status, `data` and `text` together would not fit one tree entry (measured for the
  node's widest entry, the closed one) is refused with a `NodeFieldInvalidError` naming the field
  (`data`, else `text`, else the title or status of the call), and the node keeps what it had, so
  a `data` of 16 KiB with a long `text` can be refused though each is within its own cap. The
  node's own channel opened with `data: {}` and does not repeat later changes, so a `data` set
  after the start is on the tree only. Only a node read back from a conversation stored by another
  release can carry a `null` there.
- **The title and the status text are bounded too.** Each is single-line plain text of at most 200
  characters (`MAX_NODE_TITLE_CHARS`, `MAX_NODE_STATUS_CHARS`). An extension that sets one that
  breaks the rule is refused with a `NodeFieldInvalidError`, which names the field and the
  schema's issue codes and never the value, and the node keeps the old one; a built-in node's
  status is made one line and cut instead. What is refused is the class the terminal already escapes (`plainTerminalText`: control and format
  characters and the line and paragraph separators), and newline and tab with them, since a
  title with a newline would draw as several lines and could pass for a prompt of its own. That
  refuses a zero-width joiner too, and so some emoji sequences. A front end still shows both
  escaped, never as markup, and shows the kind beside an extension's title, since a title can
  imitate a built-in's. What is stored before this check, or arrives without it, is guarded by the
  front end's own escaping, which is the guard that counts.
- **A node's `title`, status text, `text` and `data` are for front ends, and `data` never reaches
  the model.** Today the model does see text an extension's work sets: a work kind's `command` and
  `description` are in the running-tasks and task-finished notices, where the title and command
  are only escaped and kept to one line (`escapeTags`) and the output and a report are fenced as
  data. The task tools (`task_status`, `await_tasks`) return a task as a plain, unfenced tool
  result, and a sub-agent's last status and report reach its parent the same way. The loop and the
  tools still read a task, not a node, so what an extension sets with `setNode` reaches no prompt.
  When they read a node, its title and status text written by an extension are untrusted data in
  each of those places, and **must be escaped at least as they are today, and fenced where a body
  is**, never inserted as prompt text. That is a requirement on that change, which this page cannot
  enforce.
- **The states are the host's and are the same for every kind**: `running`, `completed`,
  `failed`, `cancelled`, `lost` (`idle` is for agents). An extension cannot add a state, because
  every front end has to understand state. It can add status text.
- **Entries on the node's channel** go through `emit.entry({ node, type, data, text })`, a
  capability of the same kind as `emit.event`: held to the manifest's `emits.entries`, checked
  against the contribution's schema and the same caps (`data` at most 16,384 bytes, `text` 1 to
  2,000 characters), and disarmed when the extension stops. The type must be one the extension
  contributed and declared, read from the host's record (never from the live item); the host's
  `opened` and `closed`, another extension's types and the harness's names are never declared, so
  they are refused (`ExtensionUndeclaredError`, or `ExtensionEmitError` for one declared and not
  contributed). A `node` that is not a node id, `data` that fails the schema or the caps, and
  `text` outside its range are refused with an `ExtensionEmitError` that names issue paths and
  never values. Each field of the call is read once.
- **Ownership.** `node` must be a node of a kind in the calling extension's own namespace, which
  only that extension could start (the scope starts only kinds recorded as its own). Another
  extension's node, a built-in node, an unknown id and a released one are refused alike
  (`NodeError`, `unknown_node`), so the answer is no oracle for which nodes exist. An entry after
  the node ended is refused (`node_closed`), so a channel ends where it says it does.
- **The quota.** A node holds at most `MAX_NODE_ENTRIES` (1,000) entries and `MAX_NODE_ENTRY_BYTES`
  (1 MiB) of them together, each counted as its serialized JSON; the entry past either is refused
  (`NodeError`, `entry_quota`) and counts for nothing, so the node stays usable for entries that
  fit. The host's `opened` and `closed` do not count. A change `setNode` applies counts too: one
  entry plus the UTF-8 bytes of the fields it changes (a call that changes nothing is free), and
  a refused one sets nothing.
- **The lifetime budget.** The per-node quota goes when the node is released, so each extension
  also has a budget for the whole conversation, on all its nodes together, released ones included:
  `MAX_EXTENSION_ENTRIES_TOTAL` (20,000) entries and `MAX_EXTENSION_ENTRY_BYTES_TOTAL` (32 MiB),
  in `packages/runtime/src/nodes/nodes.constants.ts`. The entries of `emit.entry` and the changes
  of `setNode` both count. The one past either total is refused with the same `entry_quota`, the
  message naming the budget (the node's or the extension's) and its limit, and counts for nothing.
  Two consequences to plan for: a node whose extension changes its status or data a thousand
  times has used its quota, so a later change, its last status included, is refused (the node's
  own end is written by the host and is never counted, so it still ends); and an extension that
  writes large entries on many nodes can use its bytes budget well before its entries budget, so
  keep what a node reports small and put a summary in its final status. The counts are kept in
  memory for the conversation and start again at zero when it is reopened.
- **The type of an entry** must be in the namespace of the extension of the node. The manifest
  holds `emits.entries` to that namespace, so another extension's type cannot be declared or
  contributed, and the registry refuses an entry of any other type as well (`NodeError`,
  `invalid_entry_type`).
- **`data` is copied once.** `emit.entry` and `setNode` take the schema's output as a plain JSON
  copy and check and send that copy only, so a getter that answers differently the second time
  decides nothing, even under a schema as permissive as `z.any()`.
- **A kind no longer contributed.** `setNode` with a `data` or `text` for a node whose kind the
  extension no longer contributes is refused with a `NodeFieldInvalidError` and sets nothing; a
  title or status alone is still applied.

## Cursors

A kind's cursor is `sequence` (the default) or `byte`. A `sequence` channel is `opened` at `s0`, the
extension's entries at `s1`, `s2`, …, and `closed`. A `byte` channel counts bytes of a stream the
host does not carry for an extension: it opens at `b0` and closes at `b0`, and `emit.entry` on it is
refused (`NodeError`, `entries_need_sequence`), so only the numbered form has entries today.

## The node on the wire

The node is on the tree channel as `node_opened`, `node_updated` and `node_closed` with `version`,
`data` and `text`, so every subscriber of the tree sees it and a stored conversation keeps it. It
has a channel of its own (named by its id), the same as any node's: `opened` (the node as it
started, with `spawnedAt` linking it to its parent's channel), each entry the extension wrote as
`{ channel, cursor, at, type, version, data, text }`, and `closed` with the node's final state.
Who may follow it is who may follow any node channel of the conversation: its clients. A
subscriber, a late one and a replay use the channel machinery every node has. The extension's own
reads stay `task:read`'s: it reads its tasks, and nothing it reads through a scope returns a node's
entries or any command's output. A conversation reopened after a restart closes the node's channel
and its tree entry as `lost`, as for any node.

## Grants

**No new grant.** Starting a node of the extension's own kind is `task:start`, and so is
`setNode`, which shapes the node it started; naming a node (`nodeOf`) and reading its own tasks is
`task:read`; cancelling its own is `task:cancel`. Reading or cancelling another extension's nodes
is `task:read-any` and `task:cancel-any`, as today. `emit.entry` needs no grant, as `emit.event`
needs none: it is gated by the manifest's `emits`. A new grant is added only when a kind does
something these do not, and as a new capability, never a widened one.

`task:read` reads the node's own state, which is its own work. It does not become a way to read a
command's complete output: that stays `output:read`, and `task:read` returns no output log. The
`-any` verbs keep today's trust: they take a session id the caller names and the service cannot
check it.

## Trust

A node kind from repository code stays behind workspace trust. A `project` extension is skipped
(`untrusted`) unless the host says its code is trusted, so its kinds are not registered and it can
start no node. A node already stored for such a kind, in a conversation opened without that
trust, is not an error: it renders as a node of a kind the front end does not know (below), and the
stored entries are read with the protocol's envelope schema only.

## Rendering a kind it does not know

A front end never trusts a kind and never refuses on it, as with `extension_event.kind`:

- A node of an unknown kind is shown from its **common fields** (title, state, times, parent)
  plus its **status text** and **`text`**, escaped as plain text. A sidebar, a tree and a
  notification need nothing more. The terminal draws it this way as a task row, with its kind as a
  small label, each string capped and escaped
  ([the chat](../../../apps/terminal/docs/chat.md#running-a-conversation)).
- An unknown entry type on its channel is shown by its `text`, or skipped.
- `data` is for a front end that knows the kind. The protocol does not look inside it: the host
  checks it against the extension's schema when it is set, and a reader checks only the envelope
  (the name patterns, the version and the caps).

## What stays outside this

- **Ordering and cursors** are the model's, not the kind's: per-channel cursors and the causal link
  from the child's `opened` to the parent's cursor ([wire-model.md](../../protocol/docs/wire-model.md#ordering)).
- **A node that outlives its extension.** The host disarms the extension's scopes when it stops,
  which refuses new calls and does not cancel what is running (see "Disarming" in the extensions
  guide). The node stays `running` until something cancels it, and becomes `lost` when the
  conversation is reopened after a restart. Disarming does not cancel the nodes an extension
  started: that is decided, and the "Starting a node" section above says so.
- **This is least privilege, not a sandbox,** like every grant: an extension is Node code, and
  what the host checks is only what goes through the services and `emit`.
