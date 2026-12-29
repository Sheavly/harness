# Sheavly UI framework

Status: this is the framework spec for umbrella issue #342 (part of #335 and #102). It is the
source of truth for the `@sheavly/protocol` `view/` module (sub-issue #676, built) and the design
of everything later; the sections about later sub-issues (the views channel, authoring and
normalisation, the runtime, the React binding, the web UI, the extended components, the
presenters, `embed`) are design, not yet built. The per-package docs link here. The U-numbers
(U1, U13, …) are the sub-issue labels of #342; U1 is #676. It supersedes the earlier per-extension
custom-renderer proposal (UI-registered custom renderers), which is demoted to an optional
_override_ tier; it reuses that proposal's code facts, corrected where the code says otherwise
(§2.2).

Markers: **[code]** read in the repo (path given), **[inf]** an inference, **[prior]** prior art
(fetched where a URL is given, else from memory and marked so), **[decide]** a decision this spec
makes, with the alternative in §19.

---

## 0. The one requirement everything else serves

> A downstream UI implements the framework **once** (its component catalogue and its surfaces),
> and then **every** extension, present and future, works in it with **no per-extension code**.

Restated as a testable property (it becomes the conformance suite, §12):

1. Every view any extension can legally emit is drawn by any conforming UI using only the UI's
   implementations of catalogue components. The UI never sees an extension name in a code path
   that decides _how_ to draw.
2. Every interaction any extension can legally declare (buttons, forms, choices, confirmations,
   media input) is performed by any conforming UI through one generic dispatcher.
3. Anything a UI does not implement is replaced _before it reaches the UI's code_ by something it
   does implement (degradation is the shared runtime's job, not the UI author's).
4. A per-extension renderer may exist only as an **override**: optional, never required, always
   with the generic rendering as its fallback.

Corollary for the harness itself (vision: "built-ins use the same API as extensions"): the
harness's own UI (tool calls, approvals, sub-agent tasks, diffs, usage) must be expressible as
catalogue trees produced by the same builders. A UI built on the reference runtime gets the
built-ins for free; a UI that does not use it must reimplement the presenters (§15).

What a UI must implement, in full: the fold rule (§5.3), the fallback algorithm and the
degradation table (§9.3, §4.4), the SGR rule for bound live sources (§6.1), dispatch (§7.1) and
drawing of the core components. Everything else (markdown, diffs, log sanitising) is done by the
host before anything is written (§4.6). A new UI can start with the 16 core components and add
extended ones over time; every step needs no per-extension code, because whatever it does not
announce reaches it degraded to core.

---

## 1. Goals and non-goals

**Goals**

- G1. One catalogue of semantic components: a core of 16 that a UI can implement in days, plus
  an extended tier that degrades mechanically to core, together expressive enough for the 12
  reference extensions and the harness's built-ins (§14).
- G1b. The wire is already normalised: a UI never parses markdown, computes diffs or strips
  escapes from stored text (§4.6). Only bound live sources reach a UI raw, with one normative
  rule (§6.1).
- G2. Views are **state, not messages**: keyed, updatable, snapshotted, replayable from the
  conversation's files.
- G3. High-rate data (logs, frames) is **bound by reference**, never pushed through view updates.
- G4. Interaction is declared data: actions (#341) with the stamped extension name, forms with a
  constraint language shared with prompts (#343), and must-honour gates as components.
- G5. Layout by meaning, theming by semantic tokens, responsive from an 80-column terminal to a
  wide web page.
- G6. Versioned, additive, capability-announced, and **conformance-tested**: "implementable in any
  UI" is a test both the terminal and a React web UI pass.
- G7. Authoring with typed builders, with an optional JSX syntax compiling to the same tree.
- G8. A framework-agnostic UI runtime plus one React binding shared by the web UI and the Ink
  terminal.

**Non-goals (v1)**

- Pixel layout, colours, fonts, CSS, animation curves.
- Arbitrary code in UIs (no extension JavaScript in any UI, except the opt-in sandboxed `embed`,
  §16, which is proposed and web-only).
- Server-side rendering to HTML or ANSI: the harness still renders nothing (vision principle 3).
  The harness stores and serves _descriptions_; UIs draw.
- Static manifest templates (§17: deferred; JSX function components cover reuse in v1).

---

## 2. Facts from the code that constrain the design

### 2.1 What exists [code]

- **Extension events**: `context.emit.event({ kind, data, text })`; the host stamps `extension`
  and `version`, parses `data` with the extension's zod schema, JSON round-trips it and checks the
  envelope (`packages/extension/src/emit/emit.types.ts`, `emit.utils.ts`;
  `packages/protocol/src/extension/extension.validator.ts`: `data` ≤ 16,384 bytes, `text` 1..2000).
  They ride the **tree channel** as `extension_event` entries (`tree.validator.ts`,
  `TREE_ONLY_EVENT_TYPES` in `channel.constants.ts`), so they are stored and replayed.
- **Tree entries are capped at 16,384 chars** (`MAX_TREE_ENTRY_CHARS`,
  `packages/runtime/src/nodes/nodes.constants.ts`): the tree is "what a sidebar needs". A
  stored channel entry of any channel is capped at 65,536 chars (`MAX_CHANNEL_ENTRY_CHARS`).
- **Conversation channels**: `CONVERSATION_CHANNEL_NAMES = [tree, usage]`
  (`packages/protocol/src/node/node.constants.ts`). The usage channel is the model for this spec:
  an `opened`/`closed` boundary, entries that carry _the state as it now is_ (not deltas), and a
  `snapshot` view sent first and not kept in the log (`usage-channel.validator.ts`). The client
  folds it with one protocol rule (`applyUsageEntry`) in `watchUsage`, built on the shared
  `followChannelView` (`packages/client/docs/design.md`).
- **Ordering**: every channel entry may carry `order`, "a position in the one write order of its
  conversation" (`packages/protocol/src/channel/cursor.validator.ts`). Transcript placement can use
  it without a shared clock.
- **Node channels**: a command's/service's output is served as `output` entries at byte offsets
  (`byte` cursor, ≤ 16 KiB per chunk, `channel.validator.ts`); an extension node kind has a
  `sequence` channel with its own `<extension>.<name>` entries (`emit.entry`), quota 1,000 entries
  / 1 MiB per node and 20,000 / 32 MiB per extension per conversation
  (`packages/extension/docs/node-kinds.md`).
- **Actions (#341, merged)**: `POST /conversations/:id/extensions/:extension/:action`, declared in
  `sheavly.json` `serves.actions`, `defineAction({ name, request, response, handler })`, 5 MB body,
  30 s deadline, errors `400 bad_request` (issues by path), `404 not_found`, `500 internal`
  (fixed message) (`apps/backend/docs/api.md`, "Extension actions"). Client:
  `client.extension({ id, name }).call(action, body)`.
- **Attachments (#574, merged)**: `AttachmentRef` (lowercase UUID), conversation-scoped store,
  `client.download('getAttachment', …)`; downloads carry `Content-Disposition: attachment`,
  `nosniff`, `CSP: sandbox; default-src 'none'`, `CORP: same-origin`.
- **Backend reachability**: binds `127.0.0.1` by default; bearer token in a header only (never in a
  URL); `Host` must be a loopback name or listed in `SERVER_ALLOWED_HOSTS`; **any `Origin` is
  refused unless listed in `SERVER_ALLOWED_ORIGINS`**, and even then **no CORS headers** are sent,
  so a page on another origin can neither send the token nor read answers
  (`apps/backend/src/api/request-origin.utils.ts`, `apps/backend/docs/api.md` "Security",
  `apps/backend/docs/serve.md`). The server is a Hono app (`build-server.helper.ts`).
- **Launcher**: `apps/sheavly` finds the server through the discovery file, verifies it with the
  handshake (HMAC proof, the token is never sent before), and is the only app allowed to depend on
  apps, through the reviewed `LAUNCHER_ENTRIES` table (`packages/eslint-config/src/layout.js`).
- **Layering**: `@sheavly/client` is a **transport** (`sheavly.transport`): _only an app may depend
  on it_ (`layout.utils.js` `edgeProblem`). A package's name must be `@sheavly/<folder>`. A new
  workspace is created with `npm run new`. `.tsx` is allowed only for the `component` file kind
  (150-line cap) and tests (`file-kinds.js`, `rules/file-kind.js`).
- **Terminal**: React 19 + Ink 8 (`apps/terminal/package.json`), with append-only native scrollback
  and a bounded live footer (`react-screen/`), plus a `classic` and a `plain` renderer; all
  third-party text goes through `plainTerminalText` (`render/terminal-text.utils.ts`); theme roles
  in `theme/`; diff rendering in `diff/` (uses `diff` ^9).
- **Licences**: `scripts/licenses.mjs` allows MIT, Apache-2.0, BSD-2/3-Clause, ISC, 0BSD for the
  run-time closure (`dependencies`, `optionalDependencies`, non-optional peers) of non-tooling
  workspaces; dev dependencies are not walked.
- **Labels**: `area/web` **already exists** for `extensions/web` (`gh label list`). A web _app_
  folder named `web` would also clash on the package name `@sheavly/web`. Hence `apps/web-ui`.

### 2.2 Corrections to the earlier custom-renderer proposal

- The cursor kind is `byte`, not `bytes`, and an **extension node with a `byte` cursor takes no
  entries** ("a `byte` channel counts bytes of a stream the host does not carry for an extension:
  it opens at `b0` and closes at `b0`", `node-kinds.md` "Cursors"). So there is **no live binary
  path for extensions today**; the earlier proposal's "custom renderer reads frames from the node's
  bytes channel" had nothing to read. Live frames need a new host capability (§6.3).
- Extension events are stored on the tree channel, whose entries are capped at 16 KiB: a 32 KB
  view could not ride there (the earlier proposal had 32 KB views on `extension_event`).
- A React binding _package_ cannot depend on `@sheavly/client` (transport rule), so "a client
  subpath plus a React package depending on it" is not allowed; the runtime must be a
  non-transport package fed through a structural interface (§11).
- `@sheavly/client` imports `node:util` in `usage/watch-node-usage.helper.ts` (`isDeepStrictEqual`):
  a browser bundle needs that replaced (small fix in the web track, §13.6).

---

## 3. Concepts

| Concept             | Definition                                                                                                                                                                                                                                                              |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Component**       | A node of the catalogue: `{ type, id?, alt?, ...props }`. Semantic (what it is), never visual (how it looks).                                                                                                                                                           |
| **Catalogue**       | The versioned set of component types with their schemas, text rule, degradation rule and tier. Defined once in `@sheavly/protocol` (`view/`).                                                                                                                           |
| **View**            | A keyed, owned tree of components on a surface: `{ owner, key, kind?, surface, anchor?, rev, root }`. State, not a message.                                                                                                                                             |
| **Owner**           | Who may change a view: an extension (stamped by the host, like `extension_event.extension`) or `harness` (built-in presenters, §15).                                                                                                                                    |
| **Surface**         | Where a view goes, by meaning: `transcript`, `status`, `panel`, `notification`, `prompt` (#343).                                                                                                                                                                        |
| **Source**          | A reference to live data a component binds to (a node's output, an extension node's entries, a frame stream). Data flows on the source's own channel, never through view updates.                                                                                       |
| **Action**          | A named operation a component triggers: `ActionRef { name, payload? }`, dispatched to the view's owner (an extension's declared action via #341, or a closed harness action).                                                                                           |
| **Local state**     | Input values, expansion, sort, scroll, tab, focus: held by the UI per `(view, component id)`, never sent unless submitted.                                                                                                                                              |
| **Capabilities**    | What a UI implements (catalogue version, optional components, surfaces), announced on its subscription.                                                                                                                                                                 |
| **Authoring shape** | What an author writes and the host accepts: the wire components plus authoring-only forms (`markdown`, a `diff` given as `before/after` or unified text, raw `log` lines). Defined in `@sheavly/ui` (§4.6).                                                             |
| **Wire shape**      | What is stored and served: core and extended components only, already normalised. Defined in `@sheavly/protocol/view/`.                                                                                                                                                 |
| **Normalisation**   | The deterministic, versioned function from authoring shape to wire shape (`normaliseView`, in `@sheavly/ui`), run by the host when a view is written (§4.6, §10.5).                                                                                                     |
| **Runtime**         | `@sheavly/ui-runtime`: the shared, framework-agnostic reference machine that folds views, degrades unsupported components, applies the SGR rule to bound sources, holds local state, dispatches actions and ships the built-in presenters. A UI writes components only. |
| **Tier**            | `core` (every UI implements, 16 components), `extended` (optional; the runtime degrades it to core with a normative rule), `override` (optional per-extension renderer, never required).                                                                                |
| **Presenter**       | A pure function from typed harness data (an item, an approval, a node, usage) to a view tree, written with the same builders extensions use, run client-side in the reference runtime (§15).                                                                            |

---

## 4. Data model

Zod-style pseudo-code. Two shapes, kept apart [decide]:

- **Wire shapes** (§4.1–§4.5): what is stored on the views channel and served to UIs. Core and
  extended components only, already normalised. They live in `@sheavly/protocol/view/` (wire
  contract; zod only) and are all a non-TypeScript UI needs to read.
- **Authoring shapes** (§4.6): what an author writes and the host accepts. The wire shapes plus
  `markdown`, a `diff` given as `before/after` or unified text, and raw `log` lines. They live in
  `@sheavly/ui`, never on the wire; the host turns them into wire shapes when a view is written.

Every string is capped; every array is capped; recursion is bounded by an explicit walk (§5.6),
not by `z.lazy` alone.

### 4.1 Shared pieces

```ts
// Identifiers
const componentId = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/); // unique within one view
const viewKey = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/); // unique per owner
const viewKind = extensionQualifiedNameSchema; // `<extension>.<name>`, declared

// Semantic tokens (theming, §8.4). Never colours.
const tone = z.enum(['neutral', 'muted', 'accent', 'info', 'success', 'warning', 'danger']);
const size = z.enum(['small', 'normal', 'large']);
const widthCls = z.enum(['narrow', 'medium', 'wide']); // responsive classes (§8.5)

// Inline text: plain string, or runs. The ONLY place styling of text happens.
const run = z.strictObject({
  text: z.string().max(2_000),
  tone: tone.optional(),
  strong: z.boolean().optional(),
  em: z.boolean().optional(),
  code: z.boolean().optional(),
  href: linkTarget.optional(), // a link run (§13.2)
});
const inline = z.union([z.string().max(4_000), z.array(run).max(64)]);

// Where a link may point. The UI always shows the destination (§13.2).
const linkTarget = z.union([
  z.strictObject({ url: z.url({ protocol: /^(https?|mailto)$/ }).max(2_048) }),
  z.strictObject({ attachment: attachmentRefSchema }), // opens/downloads via the client
  z.strictObject({ node: nodeIdSchema }), // navigate to a node (task, agent)
  z.strictObject({ view: viewKey }), // focus another view of the same owner
]);

// Text that may be inline or stored as an attachment (big code, documents; #574). On the wire only
// `code.text` uses it: the runtime loads the attachment as UTF-8 text, bounded, and parses nothing.
const textRef = z.union([
  z.string().max(48_000),
  z.strictObject({ attachment: attachmentRefSchema }),
]);

// Every component has these.
const base = { id: componentId.optional(), alt: z.string().max(1_000).optional() };
```

### 4.2 Actions, invocations, sources

```ts
// What a component triggers. The OWNER is never in the ref: it is the view's stamped owner.
const actionRef = z.strictObject({
  name: z.string().regex(KEBAB).max(128), // must be in the owner's `serves.actions`
  payload: jsonValueSchema.optional(), // ≤ 4,096 bytes, author-static
});

// The body a UI sends for any action (one generic shape; §7.1).
const actionInvocation = z.strictObject({
  view: viewKey,
  component: componentId, // the AUTHORED component's id, also when degraded (§4.4)
  payload: jsonValueSchema.optional(), // copied from the ActionRef
  values: z.record(fieldName, jsonValueSchema).optional(), // a form's / choice's values
  input: mediaInputBatch.optional(), // a media component's forwarded input (§7.5)
});

// Live data bound by reference (§6).
const sourceRef = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('node-output'), node: nodeIdSchema }), // command/service bytes [exists]
  z.strictObject({
    kind: z.literal('node-entries'),
    node: nodeIdSchema,
    types: z.array(extensionQualifiedNameSchema).max(16).optional(),
  }), // extension node entries [exists]
  z.strictObject({ kind: z.literal('frames'), stream: streamName }), // new (§6.3), proposed
]);
```

### 4.3 Core catalogue (v1.0, every UI implements all 16)

The core holds only what has no faithful mechanical fallback, or what a UI must draw itself for
safety. Everything with a mechanical degradation is extended (§4.4) [decide].

| Core component | Why it is core                                                                                                   |
| -------------- | ---------------------------------------------------------------------------------------------------------------- |
| `stack`        | the base container; the target of `row`, `columns`, `tabs` and untitled `group` degradation                      |
| `section`      | titled, collapsible grouping with heading levels; target of `group`, `tabs`, `tree` and markdown headings        |
| `divider`      | a separation with no text equivalent a UI would draw consistently; target of untitled `group` frames             |
| `text`         | styled inline runs with tone; the target of `badge`, `metric` and every unknown component's `alt`                |
| `code`         | verbatim, whitespace-exact text with a language; target of `diff` and markdown fences                            |
| `list`         | ordered/unordered items; target of `tree` and markdown lists                                                     |
| `table`        | columns with alignment, priority, sort and paging actions; target of `chart`; no faithful smaller form           |
| `kv`           | label/value facts; the compact form every UI must lay out (labels above values when narrow)                      |
| `progress`     | live state (`running`/`failed`) that UIs announce as a live region (§7.6) and the status line needs              |
| `link`         | the destination must be shown and the target kind (url, attachment, node, view) checked by the UI: a safety duty |
| `image`        | binary content fetched as an attachment and type-checked (no SVG) by the UI: a safety duty                       |
| `log`          | a bounded tail of a live source; a static text form cannot follow or bound it                                    |
| `button`       | interaction; a degraded interactive component would be unreachable                                               |
| `form`         | interaction with the shared constraint language (#343)                                                           |
| `choice`       | interaction; #343 prompts and approvals are made of it                                                           |
| `confirm`      | the must-honour gate (§7.4); safety                                                                              |

Not on the wire: `markdown` (authoring only, §4.6). Moved to extended: `row`, `columns`, `group`,
`badge`, `metric`, `tree`, `diff` (and `tabs`, `chart` as before).

```ts
// ── Layout ─────────────────────────────────────────────────────────────
stack    { ...base, type:'stack',   gap?: 'none'|'small'|'normal', children: Component[] ≤ 100 }
section  { ...base, type:'section', title: inline, level?: 1|2|3,
           collapsible?: 'open'|'closed', actions?: Button[] ≤ 4, children }
divider  { ...base, type:'divider' }

// ── Content ────────────────────────────────────────────────────────────
text     { ...base, type:'text', content: inline, size?, tone?, wrap?: 'wrap'|'truncate' }
code     { ...base, type:'code', text: textRef, language?: /^[a-z0-9+#-]{1,32}$/, title?: inline,
           startLine?: int ≥ 1, highlight?: { from: int, to: int }[] ≤ 32, wrap?: boolean }
kv       { ...base, type:'kv', items: { label: inline, value: inline | Text | Badge | Progress | Link }[] ≤ 64 }
           // Badge is extended: a UI without it gets the degraded Text (§4.4)
list     { ...base, type:'list', ordered?: boolean, items: Component[] ≤ 200 }
table    { ...base, type:'table', caption?: inline,
           columns: { key: fieldName, label: string ≤ 64, align?: 'start'|'end'|'center',
                      format?: 'text'|'number'|'percent'|'bytes'|'duration'|'time',
                      priority?: 1|2|3,                            // lower priority hides first when narrow
                      sortable?: boolean }[] ≤ 16,
           rows: { id: componentId, cells: Record<key, Cell>, actions?: Button[] ≤ 3 }[] ≤ 500,
           sort?: { by: key, dir: 'asc'|'desc' },                   // initial; local unless `paging`
           paging?: { total?: int, next?: actionRef, prev?: actionRef, sortAction?: actionRef },
           empty?: inline }
           // Cell = string | number | boolean | null | Run-array | Text | Badge | Progress | Link
progress { ...base, type:'progress', value?: number 0..1 | { done: int, total: int },  // absent = indeterminate
           label?: inline, state: 'running'|'paused'|'done'|'failed' }
link     { ...base, type:'link', to: linkTarget, label?: string ≤ 200 }
image    { ...base, type:'image', attachment: attachmentRefSchema, alt: string 1..500, size?: 'small'|'medium'|'full' }
log      { ...base, type:'log', title?: inline,
           // exactly one of `lines` and `source`
           lines?: { text: Run[] ≤ 32, tone?, at?: timestamp }[] ≤ 500,     // inline: ALREADY SANITISED by the
                                                                            // host (§4.6); no escapes on the wire
           source?: sourceRef,                                              // or bound (node-output / node-entries)
           ansi?: 'strip'|'sgr',            // bound sources only: how the UI applies the SGR rule (§6.1); default strip
           follow?: boolean,                // keep the tail in view
           tail?: int ≤ 10_000 }            // UI-local ring buffer size hint

// ── Interaction ────────────────────────────────────────────────────────
button   { ...base, id: required, type:'button', label: string 1..64, action: actionRef,
           style?: 'default'|'primary'|'subtle'|'danger' }
           // host rule: style 'danger' only inside a `confirm` (§7.4)
form     { ...base, id: required, type:'form', title?: inline, description?: inline,
           fields: Field[] ≤ 32, submit: { label, action: actionRef }, cancel?: { label, action?: actionRef } }
choice   { ...base, id: required, type:'choice', prompt?: inline,
           options: { value: string ≤ 128, label: string ≤ 64, description?: inline, tone? }[] 1..12,
           multiple?: { min?: int, max?: int }, action: actionRef }
confirm  { ...base, id: required, type:'confirm', title: inline, message: inline,
           confirmLabel: string ≤ 32, cancelLabel?: string ≤ 32, tone: 'warning'|'danger',
           child: Button | Form | Choice }          // MUST-HONOUR gate (§7.4)
```

**Fields and the constraint language** (shared with #343 prompts; the same schema is what a
prompt's answer form is made of):

```ts
const field = z.discriminatedUnion('kind', [
  { kind:'text',     name, label, help?, required?, default?: string,
    minLength?, maxLength? ≤ 20_000, multiline?, placeholder?,
    format?: 'email'|'url'|'identifier',                     // fixed, vetted validators
    pattern?: { source: string ≤ 200, message: string ≤ 200 } },   // ECMAScript `v` flag, bounded grammar: see packages/protocol/docs/view.md
  { kind:'number',   name, label, help?, required?, default?: number, min?, max?, step?, integer? },
  { kind:'toggle',   name, label, help?, default?: boolean },
  { kind:'select',   name, label, help?, required?, default?: string, options: Option[] 1..100 },
  { kind:'multiselect', name, label, help?, default?: string[], options, minItems?, maxItems? },
  // 'secret' is reserved for #343 (masked, never echoed, never stored in a view)
]);
const fieldName = z.string().regex(/^[a-z][a-zA-Z0-9_]{0,63}$/);
```

The constraint language is **closed and declarative**: a UI validates locally to give immediate
feedback, and the extension's action `request` schema validates authoritatively. The builder
`fieldsFromZod(schema)` converts a restricted zod subset to fields at **author time** and refuses
anything outside it (so a mismatch is the author's compile/test failure, not the user's).

### 4.4 Extended catalogue (optional per UI; the runtime degrades them)

Each extended component has a **normative degradation** `degrade(c): Component`, a pure,
table-driven function in `@sheavly/protocol/view/degrade.utils.ts` that every runtime ships
(a non-TypeScript UI implements it from this table and the conformance fixtures). A UI that does
not announce the component never receives it: the runtime replaces it with `degrade(c)` first,
then resolves the result again (a degradation may produce another extended component, e.g. a
`metric` inside a degraded `row`; the chain always ends in core, checked by a test, §18).

Rules common to every degradation:

- The degraded tree keeps the original's `id` on its root and `alt` where it had one.
- **An interactive component produced by a degradation dispatches as the original**: its
  `ActionInvocation.component` is the id of the authored component (the tree node, the chart),
  never a derived id, so the extension sees the same invocation whatever the UI implements.
  Derived ids are `<original id>-<suffix>` (component ids are capped at 64, so an id an extended
  component may degrade from is capped at 56; the schema says so).
- A degraded tree is not re-validated against the wire bounds (§5.6): it is derived, linear in
  size, and never stored. Depth may grow by at most 2 per nesting level of the original.

| Extended  | status   | Degrades to (normative)                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `row`     | stable   | `stack` (gap `small`) of the same children, in order                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `columns` | stable   | `stack` of one `stack` per column, in order (weights dropped)                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `group`   | stable   | with `title`: `section` (title; tone applied to the title run, `collapsible` absent); without: `stack` of `divider`, the children, `divider`                                                                                                                                                                                                                                                                                                                                    |
| `badge`   | stable   | `text` with content `[{ text: label, tone, strong: true }]`                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `metric`  | stable   | `text` with runs `label: `, `value unit` (strong, `tone`), and if `delta`: ` ↑3`/` ↓3` with tone `success` when the direction matches `good`, else `danger`                                                                                                                                                                                                                                                                                                                     |
| `tree`    | stable   | `list` with one item per root node; a node is `text` (label, then the badge as a degraded run, then ` — detail` muted); a node with children is a `section` (title = that text, `collapsible` = the node's `state`, default `open`) holding a `list` of its children; a node with `more` gets a `button` (`<id>-more`, label `Show more`, the `more` action); with `selectAction`, each node gets a `button` (`<id>-open`, label `Open`) dispatching `selectAction` as the node |
| `tabs`    | stable   | `stack` of one `section` per tab (title = label and degraded badge; first `open`, others `closed`)                                                                                                                                                                                                                                                                                                                                                                              |
| `diff`    | stable   | `code` with `language: 'diff'`, `title`, and `text` = the unified rendering of the hunks (`@@ -a,b +c,d @@` headers, ` `/`+`/`-` prefixes), preceded by a `text` line `+added −removed` when `stats`; omitted hunks add a muted `text` "N more hunks not shown" and `link`s to the `files` attachments                                                                                                                                                                          |
| `chart`   | stable   | `table` (x column + one column per series, caption = chart title or alt)                                                                                                                                                                                                                                                                                                                                                                                                        |
| `media`   | proposed | `section` (title = alt) holding `image(poster)` if any and `text` "live view not available here"                                                                                                                                                                                                                                                                                                                                                                                |
| `embed`   | proposed | its required `fallback`                                                                                                                                                                                                                                                                                                                                                                                                                                                         |

```ts
row     { type:'row', status:'stable', since:'1.0',
          align?: 'start'|'center'|'end'|'between', children ≤ 12 }     // wraps; on `narrow` a stack
columns { type:'columns', status:'stable', since:'1.0',
          columns: { weight?: 1|2|3|4, children: Component[] }[] ≤ 4,
          collapseBelow?: 'medium'|'wide' }                               // default 'medium'
group   { type:'group', status:'stable', since:'1.0', title?: inline, tone?, children }   // a framed callout / card
badge   { type:'badge', status:'stable', since:'1.0', label: string ≤ 64, tone? }
metric  { type:'metric', status:'stable', since:'1.0', label: inline, value: number | string ≤ 64,
          unit?: string ≤ 16, delta?: { value: number, good: 'up'|'down' }, tone? }
tree    { type:'tree', status:'stable', since:'1.0',
          nodes: TreeNode[] ≤ 500 (total, all levels; nesting ≤ 6), selectAction?: actionRef }
          // TreeNode = { id (≤ 56), label: inline, badge?: Badge, detail?: inline, state?: 'open'|'closed',
          //              children?: TreeNode[], more?: actionRef /* lazy expand */ }
diff    { type:'diff', status:'stable', since:'1.0', title?: inline, language?: …,
          hunks: { oldStart: int, oldLines: int, newStart: int, newLines: int,
                   lines: { op: ' '|'+'|'-', text: string ≤ 4_000 }[] }[] ≤ 200,   // total lines ≤ 5_000
          stats?: { added: int, removed: int },
          omitted?: { hunks: int, lines: int },           // set when the host cut the hunks to fit the caps
          tooLarge?: true,                                // the host stopped at its edit bound (§4.6): no hunks
          files?: attachmentRefSchema[] ≤ 2,              // the authored inputs, offered as downloads
          collapsed?: boolean }
          // the WIRE form: hunks computed by the HOST (§4.6); a UI never diffs or parses diff text
chart  { type:'chart', status:'stable', since:'1.0',
         kind: 'line'|'bar'|'area'|'sparkline',
         x: { label?, format: 'number'|'time'|'category' }, y: { label?, unit?, format? },
         series: { name: string ≤ 64, tone?, points: [x: number|string, y: number|null][] ≤ 1_000 }[] ≤ 8 }
         // total points ≤ 2_000.  degrade → table (x column + one column per series) with caption
tabs   { type:'tabs', status:'stable', since:'1.0',
         tabs: { id, label: string ≤ 32, badge?: Badge, children }[] 2..8, selected?: id }
         // degrade → stack of sections (first open, others 'closed')
media  { type:'media', status:'proposed', since:'1.0',
         source: sourceRef /* frames */, poster?: attachmentRef, alt: string 1..500,
         aspect: { w: int 1..10_000, h: int 1..10_000 },
         input?: { action: actionRef, events: ('pointer'|'wheel'|'key'|'text')[], maxRate?: int ≤ 30 } }
         // degrade → section(alt) + image(poster) if any + text("live view not available here")
embed  { type:'embed', status:'proposed', since:'1.0',
         document: textRef /* text/html */, size: 'small'|'medium'|'large'|'fill',
         bridge?: { actions: actionRef['name'][] ≤ 8 }, data?: jsonValue ≤ 16_384,
         fallback: CoreComponent /* REQUIRED: cannot be derived */ }
         // degrade → fallback.  Web UIs only (§16).
```

Capabilities announce extended components one by one, so a UI can start with core only and add
extended components over time: each one it adds replaces a degraded drawing with a native one,
and no step needs per-extension code.

**Components added after 1.0** carry a host-filled `fallback` on the wire: when the host writes a
component whose `since` is newer than `1.0`, it attaches `fallback: degrade(c)` (computed with the
host's newer protocol), so an _older_ runtime that has never heard of the type still has a core
tree. A runtime that knows the type ignores `fallback`. This is how new semantics arrive without
breaking old UIs, without the host tailoring output per subscriber.

### 4.5 Overrides (optional, never required)

A UI may register `override(viewKind, { versions, render })` for a `<extension>.<name>` view kind.
The override receives the **resolved generic tree** (and the view's optional `data`, §5.2) and may
draw it its own way; if it throws or declines, the generic rendering is used. The conformance
suite runs with **no overrides** registered: an extension that only works with an override fails
nothing in the harness, but has no claim to work in any UI, and the guide says so.

### 4.6 Authoring shapes and host normalisation [decide]

The wire carries core and extended component trees only, so a non-TypeScript UI needs the fold
rule, the degradation table, the SGR rule for bound sources and its drawing code, nothing more.
Whatever needs a parser is turned into wire components **by the host, when the view is
written**, never by each runtime.

Authoring shapes (in `@sheavly/ui/authoring/`, accepted by `context.ui` and the builders):

```ts
markdown { ...base, type:'markdown', source: string ≤ 20_000 }                 // authoring only
diff     { ...base, type:'diff', title?, language?, collapsed?, stats?: boolean,
           change: { unified: textRef } | { before: textRef, after: textRef } } // authoring form
log      { ...base, type:'log', ..., lines?: { text: string ≤ 4_000, tone?, at? }[] ≤ 500,
           ansi?: 'strip'|'sgr' }                                               // raw inline lines
// every other component: its wire shape, with author children that may again be authoring shapes
```

`normaliseView(tree, { readAttachment }) → WireTree` (in `@sheavly/ui/normalise/`):

| Authoring   | Wire               | Rule                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `markdown`  | core components    | CommonMark + GFM tables and strikethrough [inf: parser `mdast-util-from-markdown` + `micromark` GFM extensions, MIT; pinned]. Paragraph → `text` runs (strong/em/code/link runs, `href` only for allowed link targets, others kept as literal text); heading → `section` (level 1–3, deeper headings clamp to 3) holding what follows up to the next heading, the next heading's section its sibling (a heading costs one level of depth whatever the document, so a reply with headings keeps room for its lists); list → `list` (nested lists nest while the view has room, as a `stack` per item that holds more than a paragraph; what would pass the wire's depth is written as the indented lines of the item's `text`, with its markers, never dropped or refused); fenced/indented code → `code` (info string → `language` when it matches the pattern); block quote → `stack` whose `text` children are `muted`; GFM table → `table` (columns from the header, all `text` format); thematic break → `divider`; image → a `link` run to its URL labelled with its alt (no remote images); raw HTML → literal `text`. The root is a `stack` with the markdown's `id` and `alt`. |
| `diff`      | `diff` (hunks)     | `before/after` (inline ≤ 48,000 chars each or attachments ≤ 1 MiB each, read through the host's attachment store) → hunks with 3 lines of context, using `diff` (BSD-3-Clause) `structuredPatch` with `maxEditLength: 2_000` and a 200 ms timeout; past either bound the wire diff has `tooLarge: true` and no hunks. `unified` text is parsed into hunks (a malformed patch is refused, `invalid_diff`). Hunks beyond the caps are cut, with `omitted` counts. Attachment inputs are listed in `files`. `stats` computed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `log.lines` | `log.lines` (runs) | each line through the SGR rule (§6.1) in the line's `ansi` mode: `sgr` → runs with tones, `strip` → one run; every other escape and control character removed; one line per `\n`, text after the last `\r` of a line kept.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Properties:

- **Deterministic and versioned with the catalogue.** The same input and catalogue minor give the
  same output. A change to a normalisation rule is a catalogue change (a `CATALOGUE_CHANGELOG`
  entry, a minor bump). Stored entries are already normalised, so a replay never runs the
  normaliser again: an old conversation replays exactly as it was written.
- **Validated before, re-checked after** (§10.5): the authoring input is validated against the
  authoring caps; the normalised result against the wire caps (§5.6), because expansion grows a
  tree (a 20,000-character markdown can become several hundred components). Issues after expansion
  carry the path of the authored component that produced them.
- **Cost**: host CPU at write time, bounded by the caps: markdown parsing is linear in ≤ 20,000
  characters; a diff is bounded by its edit length and timeout. Results of `markdown` and `diff`
  normalisation are memoised by content hash (an LRU of 64 per extension), so re-putting a view
  whose markdown did not change costs a hash, not a parse. Budgets count the normalised size (§5.5).
- **One implementation, shared**: the host, the author testing helpers (`validateView`,
  `renderText` normalise first, so a test sees the wire) and the reference runtime's presenters
  (§15) call the same `normaliseView`.

---

## 5. The views channel (messages)

### 5.1 Why a channel, not a field on `extension_event` [decide]

- Views are **state**: a late or reconnecting UI needs the current state of every live view, not
  their history. That is exactly the usage channel's snapshot + entries pattern.
- Tree entries are capped at 16 KiB and the tree snapshot is "what a sidebar needs"; views would
  bloat both. A separate channel has its own caps, its own snapshot, its own backpressure, and a
  UI that draws no views never subscribes to it (zero cost).
- `extension_event` keeps its meaning (a typed fact with `data` + `text`), unchanged. A view is
  the presentation; an event is the data. An extension may emit both.

`CONVERSATION_CHANNEL_NAMES` grows from `[tree, usage]` to `[tree, usage, views]`.

### 5.2 Entries

```ts
const owner = z.discriminatedUnion('by', [
  z.strictObject({ by: z.literal('extension'), extension: extensionNameSchema }),
  z.strictObject({ by: z.literal('harness') }),                      // presenters (§15); never from an extension
]);

const viewHeader = {
  owner, key: viewKey,
  kind: viewKind.optional(),                         // for overrides and for an installer's listing
  surface: z.enum(['transcript', 'status', 'panel', 'notification']),   // 'prompt' is #343's own request
  anchor: z.strictObject({ node: nodeIdSchema }).optional(),             // draw with/under this node's card
  title: z.string().max(120).optional(),             // required for panel and notification
  ttl: z.int().min(1_000).max(60_000).optional(),     // notification only
  data: jsonValueSchema.optional(),                  // ≤ 16_384 B, for an override only; never needed
};

view_put     = entry({ channel:'views', type:'view_put',     ...viewHeader, rev: z.int().positive(), root: Component })
view_patch   = entry({ channel:'views', type:'view_patch',   owner, key, rev, ops: PatchOp[] 1..50 })
view_removed = entry({ channel:'views', type:'view_removed', owner, key,
                       reason: z.enum(['removed', 'expired', 'owner-stopped', 'conversation-closed']) })
// plus the family's `opened` (carries `catalogue: { major: 1, minor: n }`) and `closed`.

const patchOp = z.discriminatedUnion('op', [
  { op:'replace', id: componentId, with: Component },          // keyed subtree replacement
  { op:'append',  id: componentId, items: Component[] | Row[] | LogLine[] | TreeNode[] ≤ 200 },
                                                               // to a container's children, a table's rows,
                                                               // a log's lines, a tree node's children
  { op:'remove',  id: componentId },
]);
// Built (#677): `append` to a tree node is not implemented, since `tree` is an extended component
// that is not in the core wire; `replace` may change a component's type, and its id to a free one.

views_snapshot = { channel:'views', type:'snapshot', cursor, at,
                   views: { ...viewHeader, rev, root, placedAt: order }[] ≤ 256 }
```

Every `Component`, `Row`, `LogLine` and `TreeNode` in these entries is a **wire shape** (§4.1–§4.4):
a patch op from an author is normalised (§4.6) before it is merged or written, exactly like a put.
The `opened` entry's catalogue version also names the normalisation rules the entries were
written with.

`rev` increases by one per put/patch of a key. A runtime applies an entry only on `rev = held + 1`
(or a put of any higher rev); otherwise it asks again `from: snapshot` (the existing
`cursor_out_of_range` path of `followChannelView`). `placedAt` is the `order` stamp of the view's
first put, which fixes its transcript position for good.

### 5.3 Fold rule

`applyViewEntry({ views, entry })` in `@sheavly/protocol/views/views.utils.ts`, which returns the
new views or a refusal (`ok` / `refusal`) instead of throwing, like
`applyUsageEntry`: one rule, used by the client, the runtime, replay and tests. It validates the
_result_ (ids unique, limits held) so an entry that would break a limit is refused by the host
before it is written, never by readers after.

**As built (#681): a component of an unknown type does not refuse a view.** Fallback (§9.3) is
the point of a `fallback` and an `alt`, and an older UI that dropped a newer extension's view would
show nothing. So a view _read_ from the wire (`validateWireView`, and so the fold and every
channel schema) keeps such a component as an opaque node wherever a container holds components
(the root, `stack` and `section` children, `list` items, and an opaque node's own `children` and
`fallback`): its `type` (a well-formed type name that is not a core type), `id`, `alt`,
`fallback` and `children`, and nothing else (every other prop is dropped by the parse, never
carried). It is bounded like any component (count, depth, unique ids, size, `__proto__`, all
checked by the iterative walk before any recursive parse); a patch can address an id inside it,
and a `replace` with such a component is accepted. A malformed KNOWN component, an unknown type
that is no type name, and an unknown component where only a core one fits (a table cell, a `kv`
value, an action, a `confirm`'s child) are still refused. A view an author writes through the
host is still checked with `validateView`, where an unknown type is a mistake. The catalogue's
JSON Schema describes it as an open branch that excludes every core type name and types its `id`,
`alt`, `children` and `fallback`; it cannot say that the other props are dropped or that an
unknown type is refused where only a core component fits (`view.md`, "Opaque components").

### 5.4 Replacement vs patches [decide: keyed subtree replacement]

|                    | JSON Patch (RFC 6902)                                                  | Keyed subtree replacement (chosen)                                                   |
| ------------------ | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Addressing         | positional paths (`/children/3/rows/17/cells/x`)                       | stable component ids                                                                 |
| Concurrent change  | a path shifts when a sibling is inserted; wrong target silently        | id survives reordering                                                               |
| Validation         | must re-validate the whole result for any op; ops can create any shape | the new subtree is a component, validated by its own schema; result checks are local |
| UI cost            | UI must map JSON paths to its component tree                           | `replace(id)` = re-render one keyed component (React `key = id`)                     |
| Wire size          | minimal (one field)                                                    | one subtree; authors control granularity with ids                                    |
| Expressiveness     | any change                                                             | replace/append/remove; plus full `put`                                               |
| Replay/readability | opaque op lists                                                        | each entry is a meaningful component                                                 |

The cost of replacement (bytes) is controlled by granularity: a progress bar with an `id` is
replaced as ~80 bytes. `append` covers the only high-frequency growth shapes (log lines, table
rows, list items, tree children) without resending the container. A2UI's alternative (a separate
data model with path bindings) [prior: A2UI v0.8 spec, `dataModelUpdate`,
https://github.com/google/A2UI/blob/main/specification/v0_8/docs/a2ui_protocol.md] is more
compact for data-heavy views but makes validity depend on bound data types (the host must
validate the bound result anyway) and doubles the concepts every non-TS runtime must implement;
rejected for v1, can be added as a component (`bind`) later.

### 5.5 Storage, replay, coalescing [decide]

- **Stored like every channel** (it is a conversation channel), so `npm run replay` and a reopened
  conversation see every view (vision: every run is a file you can replay). Frames (§6.3) are the
  one exception, argued there.
- **The host keeps the authoritative state** per view in memory (that is the snapshot) and
  **coalesces writes**: per view, at most one entry per 100 ms; ops arriving within the window are
  merged (consecutive patches merge; a merge larger than the put becomes a put). What is merged
  and held is already normalised (§4.6), so a merge compares and sizes wire trees. Latest wins; the
  emitting call never blocks on I/O (validation and normalisation run synchronously so the call
  can throw, §10.5; writing is deferred).
- **Budgets** reuse the node-entry model: per owner (each extension, and the harness like any
  other) per conversation 20,000 view entries and 32 MiB, counted on the **normalised** entries actually written (after coalescing): a short
  markdown source that expands into a large tree costs its expanded size. Past it the change is
  refused with `budget_exceeded` and the view keeps its last good state.
- **Replay**: the terminal draws a transcript view at its `placedAt` in its final state with
  "(updated N times)"; `replay --step` shows intermediate states from the log.

### 5.6 Bounds

| Bound                      | Value                                                                                                                   | Why                                                                                                                                                                                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| One view (serialized root) | ≤ 48 KiB                                                                                                                | root + `data` (≤ 16 KiB) + envelope at the widest stamp, together, ≤ `MAX_CHANNEL_ENTRY_CHARS` (64 KiB) less a margin: a change is refused at admission when the view it makes would not fit as a put |
| Depth                      | ≤ 8                                                                                                                     | readable trees, bounded recursion                                                                                                                                                                     |
| Components per view        | ≤ 500 (table rows and tree nodes count)                                                                                 | render cost                                                                                                                                                                                           |
| Live views per owner       | ≤ 32; per conversation ≤ 256                                                                                            | snapshot ≤ ~12 MiB                                                                                                                                                                                    |
| Patch ops per entry        | ≤ 50                                                                                                                    |                                                                                                                                                                                                       |
| Entry rate per view        | ≤ 10/s after coalescing                                                                                                 | storage growth                                                                                                                                                                                        |
| Notification ttl           | 1–60 s                                                                                                                  | snapshot hygiene                                                                                                                                                                                      |
| Strings                    | as in §4                                                                                                                |                                                                                                                                                                                                       |
| Authoring inputs           | markdown ≤ 20,000 chars; diff inputs ≤ 48,000 chars inline or ≤ 1 MiB as attachments; raw log lines ≤ 500 × 4,000 chars | host CPU at write time (§4.6)                                                                                                                                                                         |

The view bounds above apply to the **normalised** wire tree and are checked again after
normalisation (§10.5). Large content is never inlined: logs bind to a source, big code uses a
`textRef` attachment, big diffs are cut to their caps with `omitted` counts and the inputs
offered as downloads, big tables page through actions.

### 5.7 Backpressure

Reused, not reinvented: the subscription already cuts off a slow reader and resumes it from its
cursor (`packages/client/docs/design.md`, "Resuming"). Because views are state, a reader that
falls far behind may ask `from: snapshot` and skip intermediate revisions. Live sources have their
own backpressure (§6).

---

## 6. Live sources (data binding by reference)

A component never carries high-rate data. It carries a `sourceRef`; the runtime subscribes to the
source's own channel when (and only while) the component is mounted and visible.

### 6.1 `node-output` [exists]

A command's or service's output: `followNode` on a `byte` channel, 16 KiB chunks, tail reads
(`tail:65536` bytes). Bound into `log` (tool output, long jobs). The runtime keeps a UI-local ring
buffer (`tail` lines), decodes UTF-8 (invalid bytes → U+FFFD, a sequence split across chunks
held until complete), splits lines, applies the SGR rule below in the log's `ansi` mode, and hands
the UI line runs. Terminal and web components never parse bytes themselves.

**Bound sources stay raw; the SGR rule is normative [decide].** Bound output is the one place a
UI meets unnormalised text, because `node-output` bytes are raw by nature. The alternatives were
to strip on the server: either a second, cleaned copy of every command's output (doubling the
largest data the harness stores, for one consumer) or a per-subscriber transform of a channel
that tool cards, ACP, replay and the model's own view share (the host as a renderer, rejected in
§19). Stripping would also lose meaning (red failures in a test run). Instead the spec defines the
rule, small and table-driven, in `@sheavly/protocol/view/sgr.utils.ts` (`sgrToRuns`), with
conformance fixtures; the host uses the same function for inline log lines at write time (§4.6),
so one rule serves both. A non-TypeScript UI implements it in about a hundred lines.

The rule, applied to one decoded line:

1. `ESC [` parameters `m` (SGR) is interpreted in `sgr` mode, removed in `strip` mode.
2. Every other escape sequence is removed entirely: CSI (`ESC [` … final byte 0x40–0x7E), OSC
   (`ESC ]` … BEL or `ESC \`), DCS/SOS/PM/APC (… `ESC \`), and any other `ESC` + one byte.
3. C0 controls except TAB, and C1 controls (U+0080–U+009F), are removed. A lone `\r` keeps only
   the text after the last `\r` of the line (progress bars); backspace is removed, not applied.
4. SGR parameters map to run styles: `0`/empty reset all; `1` strong; `3` em; `22` not strong;
   `23` not em; `31`/`91` `danger`; `32`/`92` `success`; `33`/`93` `warning`; `34`/`94`/`36`/`96`
   `info`; `35`/`95` `accent`; `2`/`90` `muted`; `30`/`37`/`39`/`97` and every other parameter
   (256-colour and RGB forms included, with their arguments) no tone change.
5. A line is cut at 4,000 characters with a visible `…`.

As built (`@sheavly/protocol` `view/`, the normative text is `packages/protocol/docs/view.md`
"The SGR rule"), the steps above are made exact: trailing `\r` of a CRLF line is dropped first;
an SGR has digits, `;` and `:` parameters only; an escape inside an OSC/DCS/SOS/PM/APC string
aborts it; `ESC`, intermediate bytes 0x20–0x2F and one final byte are removed together; DEL and `\n`
count as C0 controls; every format character (category Cf: the bidirectional controls, zero-width
characters, the soft hyphen, the tag characters, …) is removed except U+200C and U+200D, as are
U+2028, U+2029, U+034F, the Hangul fillers and the variation selectors supplement, and a lone
surrogate becomes U+FFFD; 39 does not reset a tone; the 4,000-UTF-16-unit cut keeps 3,999 units
and the `…`; runs are merged and split at 2,000 units to fit the wire; and runs past the `maxRuns`
a caller passes (the cap of the field it writes into) are merged into the last ones, so the text
is kept and the result fits. `viewText` runs every author string through this rule in `strip`
mode.

A UI may ignore tones (a colourless UI is conformant) but must apply steps 2, 3 and 5: they are
the safety part, and the conformance fixtures check them. `node-entries` text (§6.2) goes through
the same rule in `strip` mode.

### 6.2 `node-entries` [exists]

An extension node's sequence entries (`emit.entry`), drawn as their `text` (and `tone` if the
entry type is declared with one, §10.3). Bound into `log` or `list`. Ownership rule: an extension
view may reference only its own nodes (the host checks, `source_not_owned`); `node-output` may
reference any node of the conversation whose card the UI could show anyway (the data is already
served to every token holder; the view adds no access), but the runtime draws it inside the
extension's attributed frame (§8.3).

### 6.3 `frames` [new, proposed]: the live media path (#575)

Requirements: high rate (up to 30 fps), binary, lossy, latest-wins, not worth replaying frame by
frame.

- **Extension API**: `context.live.frames(name)` → `{ push({ bytes, mediaType, width, height }), close() }`.
  `name` is declared in `sheavly.json` `ui.streams` (namespaced). Media types: `image/jpeg`,
  `image/png`, `image/webp`, magic bytes checked by the host. Frame ≤ 2 MiB, ≤ 30 fps (excess
  dropped, latest kept), ≤ 4 open streams per conversation.
- **Wire**: a new route `QUERY /conversations/:id/live` with body `{ streams: string[] }`, answered
  as `application/octet-stream`, length-prefixed frames:
  `[u32 headerLen][header JSON {stream, seq, mediaType, width, height, at}][u32 len][bytes]`.
  Same token, Host/Origin gates as every private route. Not SSE: base64 inflates a 100 KB JPEG
  by a third at 10–30 fps.
- **Backpressure**: per subscriber the server holds at most the newest unsent frame per stream
  (latest-wins; older ones are dropped, never queued).
- **Not stored**: frames are presentation, not record. What is replayable is the view around
  them: its `poster` (an attachment the extension refreshes at a low rate, recommended ≤ 1/10 s
  and on navigation), its URL/title, and the actions taken. A replay shows posters; this is the
  one documented exception to "replay shows what the user saw", and the vision's replay principle
  ("a bug report is a file") is served by the stored actions and posters, not by video.
- The `media` component binds to it (§7.5 for input).

---

## 7. Interaction

### 7.1 Actions

- A `button`, `form` submit, `choice`, `table` paging/sort, `tree` lazy-expand/select, and `media`
  input each name an `ActionRef`. The runtime builds one generic `ActionInvocation`
  `{ view, component, payload?, values?, input? }` and sends it:
  - owner `extension` → `client.extension({ id, name: owner.extension }).call(ref.name, invocation)`
    (the #341 route). The extension name comes **only** from the stamped owner, never from the view
    body, so a view cannot reach another extension's action.
  - owner `harness` → a **closed table** of harness actions in the runtime (`answer-approval`,
    `cancel-node`, `message-node`, `stop`, `answer-prompt`), each mapped to its typed client call.
    Extensions can never produce owner `harness` (the host stamps owners).
- The extension's `defineAction.request` schema validates the invocation. `@sheavly/ui` provides
  `invocationOf({ payload, values })` (one params object, the repo's rule, not positional
  schemas) so authors don't hand-write it.
- **A `choice` submits its selection as `values: { selected: [value, ...] }`**: the key is the
  protocol's `CHOICE_VALUES_KEY`, the value an array of the chosen option values (one element for a
  single choice). Every JSON an action carries (`payload`, `values`) is at most 32 levels deep.
- **Result**: opaque JSON; the UI shows nothing from it. **The extension updates the UI by changing
  the view** (one update path, replayable), typically before it returns.
- **Pending and errors** (runtime-owned, UI-drawn via a `pending`/`error` prop every interactive
  component receives): disabled while pending; `400 bad_request` → issues mapped onto fields by
  path when they match a field name, else a form-level "invalid input"; `404` → "action not
  available"; `500` → "action failed". A UI never sees raw server messages beyond those mapped.

**As built, where it differs from the text above.** The runtime's dispatch and local state are in
`@sheavly/ui-runtime` (see [its actions guide](../packages/ui-runtime/docs/actions.md)); this is
what a UI can rely on and where it departs from the sketch:

- **Object parameters.** Every function takes one params object, the repository's rule:
  `runtime.actions().dispatch({ view, id, selected?, page?, sortBy? })`, `confirm({ view, id })`,
  `state({ view, id })` and `subscribe({ view, id, listener })`, with `view` the `{ owner, key }` of
  a held view. A dispatch never rejects: it resolves `{ sent: true, outcome: 'ok' | 'failed', … }` or
  `{ sent: false, reason }` (`confirm_required`, `pending`, `invalid`, `no_port`, …). Nothing is sent
  for a refusal.
- **The harness table has four actions**: `answer-approval`, `cancel-node`, `message-node` and
  `stop`, each with its arguments checked exactly. `answer-prompt` has no route to call yet and is not
  in the table; a harness view that names it, or any other name, is refused as
  `unknown_harness_action` and the port is not called.
- **What a table sends.** Paging sends the reference's `payload` alone, with the table's id as the
  `component`; a sort through `paging.sortAction` sends `values: { by: <column key>, dir: 'asc' |
'desc' }`. The spec was silent on both; the interaction fixtures record them. A table with no
  `sortAction` sorts locally, and nothing is sent.
- **A form's edited values are cleared after a successful submit**, and kept after a failure or a
  local refusal, since the extension owns what the view shows once it answered (a "send message"
  form must be able to empty itself). The spec was silent on this.
- **A 400 surfaces only a field name and a fixed message.** The extension's issues are read only for
  the names of the form's own fields; a field named in a 400 shows the fixed `invalid input`, and a
  400 that names none shows it on the component. The server's own text never reaches a UI. Any other
  status, and any rejection that cannot be read, shows `action failed`; a 404 shows `action not
available`; a dispatch with no port wired shows `action not available`.
- **One request in flight for each component**, until it settles: a second gesture is refused as
  `pending` and a form that is sending is not edited, even if the view was put again meanwhile and
  the component's id came back. At most 16 requests are in flight in a runtime (`busy`).
- **A multiple choice's words differ between two oracles**: the protocol's constraint language says
  `select at least N`, which the runtime uses, and `simulate` in `@sheavly/ui` says `choose at least
N` for the same rule; a test holds them to the same decisions.
- **Unmounting a component aborts nothing**: the state belongs to the runtime, and only
  `runtime.close()` aborts what is in flight.

### 7.2 Local state

Held by the runtime per `(owner, key, component id)`: field values, table sort/page-local,
tree expansion, collapsible state, selected tab, log scroll/follow, media capture. Survives view
re-renders and patches that keep the component's id; dropped when the id disappears. Never sent
unless submitted. A put that changes a field's `default` does **not** overwrite a value the user
has edited (dirty tracking), so a live-updating form does not eat typing.

### 7.3 Forms and validation

Local validation by the shared constraint language (§4.3), messages generated by the runtime
(`"at most 64 characters"`), so every UI words them the same way. Submission sends `values`
keyed by field name, typed by field kind. The same `Field` model is #343's prompt body; #343 adds
only the request/answer envelope and the `prompt` surface.

### 7.4 Must-honour semantics arrive as components, never as fields [decide]

A field an old UI does not know is ignored (additive rule). Therefore anything a UI **must** honour
for safety is a **component type**, never a property:

- `confirm` wraps an interactive child. A UI must show the title/message and require an explicit
  confirming gesture before dispatching the child's action. A UI that does not know a must-honour
  type renders its fallback/alt only, **never its interactive children** (fallback rule §9.3), so
  an old UI fails safe (the action is unreachable, not unconfirmed).
- Host rule: `button.style = 'danger'` outside a `confirm` is refused (`danger_without_confirm`).
- Limit: `confirm` is a UI courtesy; the extension cannot verify a UI honoured it. Anything that
  needs a _recorded, host-mediated_ decision is a #343 prompt (fail-closed, stored answer), not a
  view.

### 7.5 Media input forwarding (bounded, generic)

```ts
const mods = z.strictObject({ shift: z.boolean(), ctrl: z.boolean(), alt: z.boolean(), meta: z.boolean() });
const mediaInput = z.discriminatedUnion('t', [
  { t:'pointer', phase:'down'|'up'|'move', x: 0..1, y: 0..1, button: 0|1|2, mods },   // normalised to the frame
  { t:'wheel', x, y, dx: number, dy: number, mods },
  { t:'key', phase:'down'|'up', key: string ≤ 32 /* KeyboardEvent.key */, code?: string ≤ 32, mods },
  { t:'text', text: string ≤ 1_000 },                                              // IME/paste
]);
const mediaInputBatch = z.array(mediaInput).max(64);
```

The runtime batches input (≤ 50 ms or 64 events, ≤ `maxRate` batches/s, moves coalesced) and sends
it as `invocation.input` to the declared action. **Capture mode**: keyboard goes to the media only
after an explicit click/Enter into it, with a visible capture indicator; `Escape` always releases
and is never forwarded; the UI's own shortcuts are suspended only while captured. The extension's
action schema is `invocationOf(mediaInputBatch)` and it applies its own policy (#575: the same URL
policy as agent actions).

### 7.6 Focus, keyboard, accessibility

- Every interactive component has a visible label (`label` is required); every image an `alt`.
- Reading order is tree order; no meaning by position or colour alone (tones are always paired with
  text; `badge` (extended) has a label and degrades to it; `progress` has state).
- Focus is never moved by a view update except into a `prompt` (#343), which traps and restores it.
- Live announcements: `progress` state changes, `notification` and `log` (only on `failed`) are
  polite live regions on the web; the terminal rings its bell per its existing setting.
- Keyboard: every action is reachable by keyboard. Web: native buttons/inputs. Terminal: a
  "views focus mode" (key binding is the UI's choice) cycles the interactive components of live
  views; views already committed to scrollback are inert and reachable through a `/views` list.
- The canonical text (`viewText`, §9.4) is the screen-reader-equivalent baseline and what ACP gets.

---

## 8. Surfaces, layout, theming, responsiveness

### 8.1 Surfaces

| Surface        | Meaning                                                | Constraints                                                                                                                                                                                                   | A UI without it                                                               |
| -------------- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `transcript`   | inline at `placedAt`, or with its `anchor` node's card | any wire tree                                                                                                                                                                                                 | (required)                                                                    |
| `status`       | a one-line, glanceable state                           | root ∈ {`text`, `progress`, `badge`, `metric`, `row` of those} (the extended ones arrive degraded to `text` and `stack` where not announced; a UI draws a degraded `stack` on the status line joined by `  `) | transcript at its last state                                                  |
| `panel`        | a persistent side area, keyed, titled                  | `title` required                                                                                                                                                                                              | the terminal lists panels (`/views`) and draws one on demand; else transcript |
| `notification` | a transient toast                                      | `title`, `ttl`; root ≤ 2 KiB                                                                                                                                                                                  | a status-line flash, else a transcript line                                   |
| `prompt`       | a modal ask the run waits on                           | #343's own request carrying a form/choice tree; fail-closed                                                                                                                                                   | refused by the host when no subscriber announces it (#343)                    |

Surfaces are a hint plus constraints, never a command; the runtime applies the degradation column
using the UI's announced surfaces, so the UI only gets views on surfaces it supports.

### 8.2 Layout by meaning

Core: `stack` (vertical flow), `section` (titled, optionally collapsible, heading level relative to
its container), `divider`. Extended: `row` (horizontal, wraps), `columns` (side by side, collapse
below a width class), `group` (a framed callout/card), `tabs`; each degrades to core (§4.4), so a
core-only UI draws every layout as a vertical flow of sections. No sizes except semantic `size`
and width classes.

### 8.3 Attribution frame

Every extension view is drawn inside a frame the view cannot remove or style, showing the owning
extension (`⬡ notes` in the terminal; a labelled container on the web). The host stamps the
owner (§18, the forged-owner row) and the conformance fixtures check the frame (§12.1).

**As built (#682).** `attributionOf(view)` in `@sheavly/ui-runtime` is the one definition of what
the frame says (`{ ownerKind, owner, title?, label }`, `label` being `⬡ owner — title`, the title
made safe as the text UI makes every untrusted string: no control, bidi-control or zero-width
character, and a title with nothing left is absent), the text UI draws it, and the conformance
kit's `attribution/owner-shown` fixtures fail a UI that does not show the owner of every view. An
extension named `harness` is labelled `⬡ extension harness`, so it never reads as the harness's own
`⬡ harness`; reserving the name (#720) is the complete fix and this stays as defence in depth.
Right-to-left letters in a title can still reorder a label visually in a browser, so a web frame
isolates it (`dir="auto"` with `unicode-bidi: isolate`, or `<bdi>`).

### 8.4 Theming

Tokens only: `tone` (neutral, muted, accent, info, success, warning, danger), `size`, `strong/em/code`,
`style` of a button. Each UI maps tokens to its theme (terminal: `theme/` roles such as
`status.error`; colourblind theme and `NO_COLOR` keep working because tones are paired with text).

### 8.5 Responsive behaviour

The runtime tells components the surface's **width class** (`narrow` < 60 cols / < 480 px,
`medium`, `wide` ≥ 120 cols / ≥ 1024 px; a UI maps its own measure). Rules, implemented once in
the runtime where they change structure and in components where they change drawing:

- `row` → its degraded stack on `narrow`; `columns` → its degraded stack below `collapseBelow`
  (the runtime applies the §4.4 degradation for that width class, even for a UI that announces
  them).
- `table` drops columns by `priority` (3 first) on narrow and moves them into an expandable row
  detail (`kv`); never horizontally scrolls in the terminal.
- `kv` labels above values on `narrow`.
- `chart` → sparkline on narrow if supported, else the degraded table.
- `code`/`log`/`diff` wrap or truncate with a visible marker; never overflow their frame.

---

## 9. Tiers, versioning, capabilities, fallback

### 9.1 Tiers

- **core** (16, §4.3): every conforming UI implements every core component and the `transcript`
  surface. Enforced at compile time (§11.3) and by conformance (§12).
- **extended** (§4.4): optional; announced in capabilities one by one; the runtime degrades what is
  not announced, with the normative rule of each. A new UI starts with core only and passes the
  whole conformance suite (extended fixtures are checked in their degraded form); each extended
  component it adds later is checked natively from then on. No step needs per-extension code.
- **override**: optional per-view-kind renderers (§4.5); never required, never tested as required.

### 9.2 Versioning (#107)

- **Before the first public release the catalogue may change freely**: the version stays `1.0` and
  `CATALOGUE_CHANGELOG` records the changes. The rules below apply from the first public release.
  The wire schemas are strict, so a newer writer's extra prop on a known core component makes that
  component unknown to an older reader, which shows its `alt` or marker (`resolveCore`): after the
  release, growth is a new component type with a host-filled `fallback`, not a new prop.
- One catalogue version for the whole set: `major.minor` (`1.0` first). `major` changes only for a
  breaking change (a removed component, a changed meaning). A runtime cannot compute the text of a
  major it does not know, so a major bump must make the host add a `text` field (the new major's
  `viewText`) to every put; a runtime meeting an unknown major shows that text, per view. [decide]
  No major bump is planned; growth is additive, and the `text` field is reserved, not sent in 1.x.
- `minor` grows additively: a new component (with host-filled `fallback`, §4.4), a new optional
  prop only where its readers are lenient (the core components are read strictly), a new enum value **only where unknown values have a defined meaning** (an unknown `tone`
  is `neutral`; an unknown `format` is `text`). Must-honour semantics never arrive as props (§7.4).
- Each component has `status: stable | proposed | deprecated` and `since` in the catalogue table
  (`CATALOGUE` constant). An extension uses a `proposed` component only with a manifest opt-in
  (`ui.proposed: ["media"]`), the host refuses it otherwise (`proposed_not_opted_in`), and an
  installer (#332) can warn. Deprecated components keep working for at least one minor and the
  builders warn.
- `view.kind` is the extension's own name for the view (overrides key on it); there is no
  per-component version. The extension's `data` (override payload) has no version field: an
  override validates it with its own schema and declines on mismatch.
- A contract snapshot (`contract.schema.json`, already generated by `npm run schema -w
@sheavly/protocol`) covers the view schemas; a `CATALOGUE_CHANGELOG` entry is required for any
  change (guardrail, §18). A change to a degradation rule (§4.4), the SGR rule (§6.1) or a
  normalisation rule (§4.6) is a catalogue change like any other.

### 9.3 Fallback algorithm (normative, implemented once in the runtime)

```
resolve(component, caps):
  if type ∈ caps.components:                  return component with children resolved
  if type ∈ known extended:                    return resolve(degrade(component), caps)
  if component.fallback present:               return resolve(component.fallback, caps)
  if component.alt present:                    return text(alt)
  return text("[" + type + " not shown]")      // muted; never its children
```

`degrade` is the §4.4 table; an interactive component it produces dispatches as the authored
component (§4.4). An unknown container never renders its children (they may be gated by semantics the UI does not
know, e.g. a future `confirm`-like type). `alt` overrides the canonical text of any component
(useful for a precise text rendering), so builders set `alt` for nothing by default. An unknown
component reaches this algorithm because the protocol keeps it (§5.3), not because a runtime
meets it by chance: the algorithm reads only its `type`, `fallback` and `alt`.

### 9.4 Canonical text (`viewText`)

A normative, pure rendering of a view to plain text (Markdown-compatible), in
`@sheavly/protocol/view/view-text.utils.ts`, specified rule by rule (section → title line + indented
body; table → aligned text table ≤ 80 cols with a "N more rows" line; link → `label <url>`;
progress → `[####----] 50% label (running)`; button → `[Label]`; form → field list with
constraints; log bound to a source → `(live log: <node title>)`). It is defined on core
components only: an extended component's text is the text of its degradation (`diff` → the
unified text, `chart` → its table, `media` → its alt section), so the text rules and the
degradation table can never disagree.
Used by: the plain/classic terminal renderers, ACP, tests, screen-reader-equivalent checks, and
the conformance suite's expected strings. A non-TypeScript UI implements it from the rules and the
fixtures.

### 9.5 Capabilities

```ts
const uiCapabilities = z.strictObject({
  catalogue: z.strictObject({ major: z.literal(1), minor: z.int().nonnegative() }),
  components: z.array(extendedComponentType).max(64), // extended ones it implements natively
  // (row, columns, group, badge, metric, tree,
  //  tabs, diff, chart, media, embed); core is implied
  surfaces: z.array(z.enum(['status', 'panel', 'notification', 'prompt'])),
  sources: z.array(z.enum(['node-output', 'node-entries', 'frames'])),
  input: z.array(z.enum(['pointer', 'wheel', 'key', 'text'])),
});
```

- **Client side** (always): the runtime is constructed with them and resolves accordingly. No
  host involvement for rendering, so replay and many simultaneous UIs work.
- **Host side** (only where the host must decide something): the subscription carries them
  (`QUERY /subscribe` body gains `ui?: UiCapabilities`, stored per subscription, additive). The host
  aggregates **presence**: `context.ui.presence()` → `{ subscribers, surfaces, components }`
  with a change callback. Two consumers need it: #343 (fail closed with no `prompt`-capable
  subscriber) and #575 (no standalone window while a `media`-capable UI is attached). The host
  **never** tailors views per subscriber (that would make it a renderer and break replay).

---

## 10. Author SDK

### 10.1 Packages [decide, by the layering rules]

| Package                            | Domain             | Depends on                                      | Holds                                                                                                                                    |
| ---------------------------------- | ------------------ | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `@sheavly/protocol` (`view/`)      | generic            | zod                                             | **wire** schemas, `CATALOGUE`, `applyViewEntry`, `degrade`, `sgrToRuns`, `viewText`, constraint validation                               |
| `@sheavly/ui` (new, `packages/ui`) | generic            | protocol; `diff` (BSD-3), markdown parser (MIT) | **authoring** schemas, builders `ui.*`, `normaliseView` (§4.6), the JSX runtime, `fieldsFromZod`, `invocationOf`, author testing helpers |
| `@sheavly/extension`               | generic            | core, protocol, runtime, ui                     | `context.ui` capability, manifest `ui` section, host validation and normalisation (calls `normaliseView`)                                |
| `@sheavly/ui-runtime` (new)        | generic            | protocol, ui                                    | the reference UI runtime (§11), the built-in presenters (§15) and conformance fixtures/runner                                            |
| `@sheavly/ui-react` (new)          | generic            | ui-runtime; peer `react`                        | React binding (§11.4)                                                                                                                    |
| `@sheavly/client`                  | generic, transport | protocol                                        | `watchViews`, `followFrames`, subscription `ui` capabilities                                                                             |

Why `@sheavly/ui` is a package of its own, not a folder in `@sheavly/extension`: extensions,
built-in presenters (in `ui-runtime`, §15) and test fixtures all need the builders and the one
normaliser; the runtime and UIs must not pull the extension host. Why the normaliser is not in
`@sheavly/protocol`: it needs parsers (`diff`, a markdown parser), and the protocol depends on zod
only; the wire contract it produces is still the protocol's. It has its own reason to change (the authoring surface)
and depends only down the graph (layers.md "A new package"). The JSX runtime needs a
`jsx-runtime` export subpath, which the exports shape rule does not allow today: one reviewed
exception in `packages/eslint-config` (§18).

### 10.2 Builders

```ts
import { ui } from '@sheavly/ui/builders/builders.utils';

const run = ({ done, total, failed, state }: Run) =>
  // state: 'running' | 'failed' | 'done'
  ui.stack(
    ui.progress({ id: 'bar', value: { done, total }, label: 'tests', state }),
    ui.row(
      ui.metric({ label: 'Passed', value: done - failed, tone: 'success' }),
      ui.metric({ label: 'Failed', value: failed, tone: failed ? 'danger' : 'muted' }),
    ),
    failed > 0 &&
      ui.button({ id: 'rerun', label: 'Rerun failed', action: 'rerun-failed', style: 'primary' }),
  ); // falsy children are dropped
```

Builders are typed from the zod schemas (`z.input<…>`), fill defaults, drop falsy children,
compute nothing hidden, and are pure (a view is plain JSON). `ui.table.fromRows(rows, columns)`,
`ui.chart.fromSeries`, `ui.diff.between(before, after)`, `ui.form.fromZod(schema, { labels })` are
conveniences over the same shapes. Builders produce **authoring** shapes (`ui.markdown(source)`,
`ui.diff.between` stay unexpanded); the host normalises them (§4.6). Builders come first; JSX
(§10.3) is a thin layer on top of them, added afterwards [decide].

### 10.3 JSX (optional, compiles to the same tree)

```tsx
/** @jsxImportSource @sheavly/ui */ // or "jsxImportSource": "@sheavly/ui" in tsconfig
const Result = ({ test }: { test: TestResult }) => (
  <row>
    <badge label={test.ok ? 'pass' : 'fail'} tone={test.ok ? 'success' : 'danger'} />
    <text content={test.name} />
  </row>
);

const Run = ({ results }: { results: TestResult[] }) => (
  <section title="Tests" collapsible="open">
    <list
      items={results.map((test) => (
        <Result test={test} />
      ))}
    />
  </section>
);

context.ui.put({
  key: 'run',
  surface: 'transcript',
  kind: 'tests.run',
  root: <Run results={results} />,
});
```

- A custom automatic JSX runtime (`@sheavly/ui/jsx-runtime`, `jsx-dev-runtime`): `jsx(type, props)`
  returns the component object for a string type (catalogue intrinsic) and calls the function for
  a function component. No React, no reconciler, no hooks, no state: views are values.
- Types: the runtime exports `JSX.IntrinsicElements` mapped from the catalogue schemas
  (`{ stack: StackProps; table: TableProps; … }`), `JSX.Element = Component`, children typed per
  container (`children?: Child | Child[]` maps to `children`/`items` as the schema says).
  `jsxImportSource` scoping means a workspace that also uses React JSX is unaffected per file.
- Configuration per extension: `tsconfig` `"jsx": "react-jsx", "jsxImportSource": "@sheavly/ui"`
  (or the per-file pragma). In this repo a Sheavly-JSX file is a `component` kind `.tsx` file; the
  file-kind rule's wording "a React view" becomes "a UI component (React or Sheavly JSX)", and a
  lint check pins `jsxImportSource` per workspace (§18).

### 10.4 The extension capability and manifest

```ts
// context.ui (no grant: gated by the manifest's `ui` section, like `emit` by `emits`).
// `Component` here is the AUTHORING shape (§4.6); what is written is its normalised wire form.
type ExtensionUi = {
  put(view: {
    key: string;
    surface: Surface;
    root: Component;
    kind?: string;
    anchor?: { node: NodeId };
    title?: string;
    ttl?: number;
    data?: unknown;
  }): ViewHandle;
  notify(n: { title: string; body?: Inline; tone?: Tone; ttl?: number }): void; // sugar: a notification view
  presence(): Presence;
  onPresence(listener): Unsubscribe; // §9.5 (lands later, U25)
};
type ViewHandle = {
  replace(id: string, with_: Component): void;
  append(id: string, items: readonly unknown[]): void;
  remove(id: string): void;
  put(root: Component): void; // whole-tree replacement, same key
  close(): void; // view_removed
};
```

```jsonc
// sheavly.json
"ui": {
  "views": ["tests.run", "tests.summary"],     // view kinds (namespaced); `kind` must be one of these
  "surfaces": ["transcript", "status", "panel", "notification"],
  "streams": ["browser.page"],                 // frame streams (§6.3)
  "proposed": ["media"]                        // proposed components/sources it opts into
},
"serves": { "actions": ["rerun-failed", "page-input"] }
```

The functions `@sheavly/ui` ships (`normaliseView`, `invocationOf`, `simulate`, `formFromZod`) take
one params object where they have more than one input; `context.ui` above is the host's (#679).

The manifest change touches the schema, `packages/extension/sheavly.schema.json` and
`packages/extension/docs/manifest.md` together (the repo's rule; the manifest rejects unknown keys).

### 10.5 Host validation and errors (paths and codes, never values)

On every `put`/op the host runs one pipeline, synchronously, before anything is merged or written:

1. **Validate the authoring input**: the authoring schema (§4.6) and the authoring caps (§5.6);
   `kind` declared; surface declared; every `ActionRef.name` in this extension's
   `serves.actions`; `danger` only under `confirm`; sources owned (§6.2) and declared streams;
   proposed opt-in; attachment refs well-formed (existence: stretch, except diff inputs, which are
   read in step 2 and refused with `invalid_attachment_ref` when missing).
2. **Normalise** (§4.6): markdown expanded, diffs turned into hunks, inline log lines sanitised.
3. **Re-check the result**: the wire schema, the wire bounds (§5.6: size, depth, component count)
   on the normalised tree, unique ids (expansion creates no ids, so an author's ids stay the only
   ones), and the surface constraints, which apply to the normalised root.
4. **Fold check**: `applyViewEntry` on the held state (rev, ids unique across the whole view).

Normalisation happens after validation so an invalid input never costs a parse, and the caps are
checked again after it because expansion grows trees. A refusal at any step throws
`ExtensionUiError` and the view keeps its last good state:

```ts
class ExtensionUiError extends Error {
  failure: 'invalid-view' | 'undeclared' | 'budget_exceeded' | 'deactivated' | 'no-sink';
  issues: { path: string /* 'root.children.2.rows.r17.cells.status' */; code: UiIssueCode }[]; // ≤ 20
}
type UiIssueCode =
  | 'invalid_type'
  | 'too_big'
  | 'too_deep'
  | 'too_many_components'
  | 'duplicate_id'
  | 'unknown_component'
  | 'unknown_target'
  | 'undeclared_action'
  | 'undeclared_view_kind'
  | 'undeclared_surface'
  | 'surface_constraint'
  | 'danger_without_confirm'
  | 'source_not_owned'
  | 'undeclared_stream'
  | 'proposed_not_opted_in'
  | 'invalid_attachment_ref'
  | 'invalid_diff';
```

Paths use component ids where present (`rows.r17`) so they are stable and readable; an issue found
after normalisation (step 3) carries the path of the authored component that expanded into it
(`root.children.1` for a markdown that became too big), never a path inside the expansion. The
same pipeline is exported to authors (`validateView(view, manifest)` in `@sheavly/ui/testing`),
so a unit test fails exactly where the host would.

### 10.6 Testing without a UI

```ts
import { renderText, validateView, simulate } from '@sheavly/ui/testing/views.fake';

expect(validateView(run(state), manifest)).toEqual([]);
expect(renderText(run(state))).toMatchInlineSnapshot(`
  ## Tests
  [####----] 50% tests (running)
  Passed 5   Failed 1
  [Rerun failed]`);
const invocation = simulate(run(state), { view: 'run' }).click('rerun'); // → ActionInvocation
await rerunFailed.handler({ input: invocation, signal }); // drive the action directly
```

The shipped signatures are `validateView(view)` (it takes no manifest) and
`simulate({ root, key })`, which takes one params object; the snippet is the spec's shape.
`renderText` is `normaliseView` then `viewText` (the canonical text of what a UI will receive, with
every extended component in its degraded form); `simulate` builds exactly what the runtime would
send (`fill`, `select`, `submit`, `choose`, `confirm`). An outside-consumer test (pattern of
`packages/extension/src/host/__tests__/outside-consumer.test.ts`) proves it with public exports.

---

## 11. UI SDK and runtime

### 11.1 Feeding the runtime without depending on the transport

`@sheavly/ui-runtime` must not depend on `@sheavly/client` (transport rule). It declares
structural ports; an app wires them from the client in a few lines:

```ts
type ViewFeed = {
  current(): ViewsState;
  onChange(listener: (s: ViewsState) => void): () => void;
  ended: Promise<void>;
};
type ActionPort = {
  extension(
    name: string,
    action: string,
    body: ActionInvocation,
    signal: AbortSignal,
  ): Promise<unknown>;
  harness(action: HarnessAction, signal: AbortSignal): Promise<unknown>; // closed table
};
type SourcePort = {
  nodeOutput(node, from, signal): AsyncIterable<{ offset: number; text: string }>;
  nodeEntries(node, signal): AsyncIterable<{ type: string; text: string }>;
  frames?(streams, signal): AsyncIterable<Frame>; // when supported
};
type AttachmentPort = (
  ref: AttachmentRef,
  signal,
) => Promise<{ bytes: Uint8Array; mediaType: string }>;

// app (has the client):
const views = await watchViews({ client, id, capabilities, signal }); // @sheavly/client/views/
const runtime = createUiRuntime({
  feed: views,
  actions: actionPortOf(client, id),
  sources: sourcePortOf(client, id),
  attachments: attachmentPortOf(client, id),
  capabilities,
});
```

**As built (#681).** The runtime folds the feed itself, so `ViewFeed` is the raw feed, not a
folded `ViewsState`: `subscribe(listener)` delivers `{ type: 'snapshot' | 'entry', … }` events as
untrusted values (the runtime validates them) and `requestSnapshot()` asks for the snapshot again
on a refusal that says so. The source port is built (a `sources` option of `createUiRuntime` and `runtime.live()`; see
[live sources](../packages/ui-runtime/docs/live-sources.md): its chunks are bytes, its methods
return async iterables, and its `from` is the runtime's business). The action port is built too (an
`actions` option of `createUiRuntime`, and `runtime.actions()`): its methods take one params object
(`extension({ extension, action, body, signal })` and `harness({ call, signal })`, where `call` is
the closed table's `HarnessCall`), not the positional sketch above, and the runtime ships no adapter,
so each app writes its few lines from the client (the terminal and the web UI with their apps).
Without a port every dispatch is refused as `no_port`. The attachment port is not built yet.
`runtime.views(surface)`, `view(ref)`, `resolve(node)`, `subscribeView`, `subscribeSurface`,
`state()`, `subscribeState`, `resync()`, `diagnostics()`, `live()`, `local()`, `actions()` and
`close()` are the surface; see
[the runtime's docs](../packages/ui-runtime/docs/views-store.md). The runtime is `resyncing` from
a refusal that asks for the snapshot until one arrives; it has no timers, so the app owns any
timeout and calls `resync()`. A view holding a component this version does not know is **kept**:
the protocol's schemas keep it as an opaque node (`type`, `id`, `alt`, `fallback`, `children`;
every other prop dropped) wherever a container holds components, the fold holds the view and
`resolve` degrades the node as §9.3 says, so **an unknown component never reaches a UI's code and
the user sees what it falls back to**; the runtime counts the nodes it degraded as
`unknownComponents`. Where only a core component fits (a table cell, a `kv` value, an action, a
`confirm`'s child) an unknown one still refuses the view, counted as `unknownComponentViews`. Spec
§9.3 rule 1 (an extended component a UI registered is kept by `resolve`) is not implemented.

### 11.2 What the runtime does (so a UI only draws)

- Folds the feed (`applyViewEntry`), groups by surface, orders transcript views by `placedAt`,
  exposes `views(surface)`, `view(owner, key)`, and change notifications per view (fine-grained, so
  React re-renders one view).
- **Resolves** every tree for the UI's capabilities (§9.3) and responsive class (§8.5) and caches
  by `(rev, class)`. The UI receives only component types it registered.
- **Does not normalise** stored content: markdown, diffs and inline log lines arrive already
  normalised by the host (§4.6). What stays in the client is what cannot be done at write time:
  - **bound live sources**: `node-output` bytes and `node-entries` text → line runs through the
    normative SGR rule (§6.1), into a ring buffer;
  - **degradation**: the table-driven `degrade` (§4.4) and the fallback algorithm (§9.3);
  - **`textRef` loading**: a `code` attachment fetched and decoded as UTF-8 (bounded), with a
    loading state; nothing is parsed;
  - **local state, dispatch, sources** (below).
    The one exception is the built-in presenters (§15): they run in the client on typed harness
    data and call the same `normaliseView` from `@sheavly/ui` on their own output, so the reference
    runtime carries the normaliser for them, never for stored views.
- **Dispatches** actions (§7.1) with pending/error state per component; enforces `confirm`
  (a confirm's child cannot be dispatched without `runtime.actions().confirm({ view, id })`
  first); rate-limits media input.
- **Holds local state** (§7.2) with dirty tracking.
- **Manages sources**: subscribe on mount/visibility, unsubscribe on unmount, ring buffers,
  latest-wins frames, decoded once.
- **Reports** capabilities (`runtime.capabilities()`), render errors (`onError`), and limits a UI
  should apply (max rendered rows before "show more").
- **Text renderer**: `renderTextUi(runtime)` draws every surface as text: the reference
  implementation that the plain/classic terminal modes use and that passes conformance first.
- **Ships the built-in presenters** (§15): a UI built on the reference runtime gets tool calls,
  approvals, the task tree, diffs and usage for free. A UI that does not use the reference runtime
  must reimplement the presenters (from §15 and their fixtures) or wait for a later issue that
  moves them host-side as views; the typed wire data stays the source of truth either way.

So a UI that does not use the reference runtime implements: the fold rule, the fallback algorithm
and degradation table, the SGR rule for bound sources, local state, dispatch with the closed
harness action table, drawing, and (for built-ins) the presenters.

**As built, dispatch and local state** (see [the runtime's actions
guide](../packages/ui-runtime/docs/actions.md)). Both are `runtime.actions()` and `runtime.local()`,
and a UI draws what they say and sends the gestures: it never builds an invocation and never names
an extension. The owner an action reaches is the one the host stamped on the held view; a payload,
a value or a forged body never picks it. An action's state (`idle`, `pending`, `error`, with the fixed
messages) and a component's local snapshot are each the same object until they change, so a UI reads
them as store snapshots. The extension name and the harness table are the runtime's: an app only
wires the port. The one departure from the text above is that `RenderContext` has no `dispatch`,
`pending`, `error` or `local`: a binding gives its components those its own way (hooks, in React).

### 11.3 The registry a UI fills (compile-time completeness)

```ts
type CoreType = typeof CORE_COMPONENTS[number];               // from CATALOGUE
type Impl<T extends ComponentType, Out> = (props: ResolvedProps<T>, ctx: RenderCtx<Out>) => Out;
type Catalogue<Out> =
  { [T in CoreType]: Impl<T, Out> } &                          // every core component REQUIRED
  { [T in ExtendedType]?: Impl<T, Out> };                      // extended optional → announced

const catalogue = defineCatalogue<Out>({ stack, section, …, confirm, /* optional: */ row, chart });
// capabilities.components is DERIVED from the keys present, never hand-written.
```

`RenderCtx` gives `children(node)`, `local(id)`, `dispatch(id, values?)`, `pending(id)`,
`error(id)`, `widthClass`, `live(source)`, `attachment(ref)`. A UI that forgets a core component
does not compile; a UI cannot lie about extended support.

### 11.4 `@sheavly/ui-react`: one binding for the web and the Ink terminal

```ts
<UiRuntimeProvider runtime={runtime} catalogue={catalogue}>
  <Surface name="transcript" />                // or useViews('transcript') to place views yourself
</UiRuntimeProvider>
// hooks: useViews(surface), useView(owner, key), useLocal(id), useAction(id), useLive(source),
//        useAttachment(ref), useWidthClass()
// defineReactCatalogue<{ stack: FC<…>, … }>()  → Catalogue<ReactNode>
```

It imports only `react` (peer, ^19), never `react-dom` or `ink`. **Can Ink reuse it? Yes, and that
is the strongest portability proof:**

- Ink is a React renderer with its own reconciler; context, hooks, state and effects behave as in
  React DOM. The binding uses only those. Host primitives (`<Box>`/`<Text>` vs `<div>`/`<span>`)
  live exclusively in each app's catalogue implementation.
- Both apps are on React 19 (terminal: `react ^19.3.1`, `ink ^8`). One React major across the
  repo is a constraint to keep (a guardrail can assert both apps resolve the same React).
- The terminal's append-only scrollback affects _where_ a view mounts, not how components work:
  a live transcript view renders in the bounded live footer; when it is removed, idle (no rev for
  N s, default 10), or the run ends, the terminal commits its current state to scrollback
  (`<Static>`). That placement policy is terminal app code, written once, for every view.
- The terminal's `classic` and `plain` modes are not React: they use the runtime's text renderer.
  So the same runtime drives three renderers (text, Ink, DOM): the "any UI" claim is exercised
  three ways in this repo.

**As built (#682), where it differs from the sketch above.** The package exports plain `.ts`
modules, so the components are function components in `*.helper.ts` files written with
`createElement` (`provider.helper`, `surface.helper`), not `.tsx` (the layout check lets a package
export no `component` kind). Exists now: `UiRuntimeProvider`, `Surface`, `useViews(surface)`,
`useView({ owner, key })` (one params object, like the runtime's `view(ref)`), `useWidthClass()`
and `defineReactCatalogue(components)`, and the hooks below (`useLive`, `useViewRef`, `useAction`
and `useLocal`); `useAttachment` waits for the runtime's attachments. `defineReactCatalogue` is not curried (`defineReactCatalogue<{…}>()` in
the sketch): it takes the map of components, each a component receiving
`{ component, children, context }` (the runtime renderer's parameters, with `children` already
rendered), and is a thin adapter over `defineCatalogue`, so the runtime's rule that every core
component is required stays the one place it lives. The width class is fixed when the runtime is
created, so `useWidthClass()` never re-renders. The attribution frame (§8.3) is mandatory: the
provider takes a required `frame` prop (`({ attribution, children }) => ReactNode`, the UI's own
look, an Ink `<Box>` or a `<div>`), `Surface` always draws each view inside it, and `ViewFrame({ view })`
does the same for an app that places views itself with `useViews`; a provider with no `frame` does
not compile and refuses to render. The terminal (#683) and the web UI (#689) must each supply one.
A catalogue component that throws leaves its view's frame standing around the provider's optional
`failed` node and calls `onViewError({ attribution })`, and the other views are untouched; an
`onViewError` that throws is rethrown afterwards, not into the surface, and React still logs a
caught render error to the app's console. The frame is the UI's own trusted code, called while a
view renders: a frame that throws fails the surface like any app component. The
conformance kit passes through `minimalReactCatalogue` (containers composed from their children) and
`react-test-renderer`, comparing the text of each view with its frame, and the package's lint
(`reactBindingConfinement`) refuses `react-dom`, `ink`, `react-native`, `react-reconciler` and the
client in its source. See
[the package's docs](../packages/ui-react/docs/binding-guide.md).

**As built, the hooks that act.** `ViewFrame` sets the view's `{ owner, key }` (the owner the host
stamped) in a context, and `useViewRef` reads it, so no hook takes a view from its caller and a
component can only act on the view it is drawn in. `useAction({ id })` returns `{ state, dispatch,
confirm }`: `state` is the runtime's action state for the component, `dispatch(gesture?)` and
`confirm(gesture?)` take only what a gesture adds (`selected`, `page`, `sortBy`) and resolve with what
the runtime did, never rejecting. `useLocal({ id })` returns the runtime's local snapshot with the
writers `fill({ field, value })`, `select(values)`, `setOpen(open)`, `sortBy(by)` and `reset()`. Both
take one params object (the sketch's `useLocal(id)` is not the repository's shape), re-render only
the component they are used in, read the runtime through `useSyncExternalStore` and return the same
object until the state changes. A component that has no id is not interactive. An unmount aborts
nothing. The app wires the runtime's `actions` port; the conformance kit's interaction fixtures pass
through `mountReactWith`, which performs each step with the hooks' own handles, in `StrictMode` too.

**As built (#683).** The terminal's catalogue is in `apps/terminal/src/views/`: `terminalCatalogue`
(`defineReactCatalogue` of the 16 core components, one `*.component.tsx` each) and `terminalFrame`
(the §8.3 frame: a header built from the runtime's attribution and never from the view, the owner
whole and the title cut, every body row behind a gutter). `terminalViews({ runtime, columns, palette,
noColor })` builds the provider tree around them, and a `ViewEnvironment` gives every view the
screen's columns, palette and `NO_COLOR`. The runtime's width class decides structure, the columns
cutting. Every string passes the escaping primitives; tones carry a mark so none is told by colour
alone; links show their destination; a table gives up columns by priority and falls back to
records; a log draws its last 20 lines; `button`, `form`, `choice` and `confirm` are drawn inert
(input is #686). The `classic` and `plain` modes use the runtime's text renderer through
`textOfViews(runtime)`, with the frame labels and no styling. The conformance kit passes through the
Ink catalogue with no override (`runConformance({ name: 'terminal-ink', … })` over Ink's own
`renderToString({ columns })`, not `ink-testing-library`, whose width is fixed at 100) and through
the text path. The Ink chat draws the transcript views of a conversation live in its footer and
writes each once to the scrollback (one anchored to a node whose card it has drawn has a `↳` row
naming it), shows status views and the newest notification in the status line, and lists and draws
panels on demand with `/views`; the `classic` screen does the same, the plain line chat prints each
view once as text and `follow` shows the views anchored to the followed node, so `textOfViews`
itself is not wired into a screen; `npm run replay` draws a stored conversation's views through the
text path (each once at its place, `--step` for each change). Gaps: `format` is not
applied, collapsible sections are drawn open, images are alt text only, and the frame cannot protect
against a component that draws a raw string. See
[the terminal's views](../apps/terminal/docs/views.md).

Why a package and not a client subpath: the client is a transport that only apps may depend on;
a React binding that both apps share must be a package; making it depend on a structural runtime
keeps it transport-free and testable with fakes.

---

## 12. Conformance (so "implementable in any UI" is a test)

### 12.1 Fixtures

`@sheavly/ui-runtime/testing/conformance.fake.ts` exports `CONFORMANCE_FIXTURES`, each:

```ts
type Fixture = {
  name: string; // 'table/priority-columns-narrow'
  covers: ComponentType[]; // which catalogue entries it exercises
  capabilities?: Partial<UiCapabilities>;
  widthClass?: WidthClass;
  entries: ViewsChannelEntry[]; // WIRE entries (already normalised), built with @sheavly/ui builders
  // and `normaliseView`; serialised to JSON for non-TS UIs
  expect: {
    text: string[]; // strings that MUST be visible (labels, values, link destinations)
    absent?: string[]; // MUST NOT be visible (children of an unknown container, raw ESC…)
    interactions?: { do: Interaction; invocation?: ActionInvocation; blocked?: true }[];
  };
};
```

Coverage: every core component; every extended component both natively (run only when the UI
announces it) and degraded (run for every UI: a core-only UI passes the whole suite); every
surface and its degradation; patches (replace/append/remove, stale rev → resync); local state
survives a patch; dirty fields survive a put; unknown component with/without `fallback`/`alt`; a
future must-honour container (children never shown); `confirm` blocks until confirmed; form
validation messages; paging/sort invocations; a degraded tree's lazy-expand button sends the
tree node's id; link destinations visible for every link target kind; injection strings (ANSI
CSI/OSC in bound sources, bidi overrides, zero-width, `javascript:` URL refused at the schema);
the SGR rule's table (every step of §6.1, with tones optional); host-normalised content as it
arrives (markdown-derived trees with HTML as literal text, diff hunks); width classes
(narrow/wide); large-log bounded render.

The suite grows with the catalogue: it lands with the first runtime issue covering the core, and
every issue that adds a component or rule adds its fixtures in the same PR (§18).

### 12.2 The runner

```ts
runConformance({
  name: 'terminal-ink',
  mount: (fixture) => Mounted, // the UI's adapter: renders the fixture through the runtime
});
type Mounted = {
  visibleText(): string; // accessible/visible text, normalised whitespace
  interact(i: Interaction): Promise<void>; // click(id) | fill(id, field, value) | submit(id) | choose(id, values)
  // | confirm(id) | expand(id) | sort(id, key) | input(id, batch)
  sent(): ActionInvocation[]; // what reached the fake ActionPort
  unmount(): void;
};
```

The runner is a vitest suite generator (dev-time), parameterised by the adapter. Implementations:
the runtime's own text renderer (in `ui-runtime`), the Ink catalogue (`apps/terminal`, with
`ink-testing-library`, MIT), the DOM catalogue (`apps/web-ui`, jsdom + Testing Library, MIT; dev
dependencies only). All three must pass the same fixtures with **no overrides**.

**As built (#681), where it differs from §12.1–§12.2.** The kit is in
`@sheavly/ui-runtime/testing/`: `conformance-fixtures.fake` (`conformanceFixtures()`, a function
as fakes export functions, not constants) and `conformance-run.fake` (`runConformance({ name,
mount })`). A `Fixture` has an `input` (`{ kind: 'feed', events }`, the raw feed events including
snapshots, or `{ kind: 'tree', root }`, one wire tree through `resolve` alone, for what the fold
would refuse, a hostile value or an unknown type where only a core component fits; a component of
an unknown type in a container is kept by the fold, so the `fallback/feed-*` fixtures send it
through a feed, snapshot, put and patch) instead of `entries`; `capabilities` is
`{ surfaces }` (components are derived from the catalogue); `expect` adds `order`; the width
classes are `narrow | medium | wide`; `covers` holds the `CATALOGUE` entries and rules
(`patch/replace`). `Mounted` is `{ visibleText(), unmount() }` plus, for a UI that takes
gestures, the optional `interact` and `sent`, described below. The extended components are reserved
without schemas, so there are no native extended fixtures: every extended name is one fixture's
degraded case. The fixtures are also written to `conformance-fixtures.json` in the package root
(not an `exports` entry: the layout check allows only whole file kinds; a test holds the file's
text equal to the generator's output). `covers` is self-declared: the coverage check proves each
entry is claimed by a fixture, not that the fixture exercises it. See
[the author's guide](../packages/ui-runtime/docs/ui-authors-guide.md).

**As built, interaction fixtures.** They are a second kit, `interactionFixtures()` and
`runInteractionConformance({ name, mount })`, which a UI with no input does not run (they are not in
`conformanceFixtures()` or the JSON file). A fixture has an `input` of `{ kind: 'interaction',
events, steps }`; a step is a gesture (`click`, `fill`, `submit`, `choose`, `confirm`, `page`, `sort`,
named by the component's id; `expand` and `input` come with the components that have them), an
optional scripted `answer` from the extension, and what it must come to (the call that reached the
port, or why nothing did, the fixed messages shown). `Mounted` gains `interact({ step, answer? }):
Promise<StepOutcome>` and `sent(): PortCall[]`, not `interact(i): Promise<void>` and
`sent(): ActionInvocation[]`: a `PortCall` is `{ by: 'extension', extension, action, body }` or
`{ by: 'harness', call }`, because the extension's name, which the stamped owner alone decides, is
not in the invocation, and a harness call has none. Each step's problems name the step and the
fixture's own words, never a value of the UI. The text renderer, which has no gestures, performs a
step through `runtime.actions()` and `runtime.local()`; the React binding performs it with the
handles `useAction` and `useLocal` return and reads the fixed messages a step expects back from
the text its components drew for them, so a component that takes the hooks and draws no state fails;
the same fixtures run against both, in `StrictMode` and with a check that nothing is left
subscribed after unmount.

### 12.3 ACP editors (#57) without our catalogue

An ACP host maps: transcript views → `agent_message_chunk` text (`viewText`, Markdown); a view
anchored to a tool-call node → that tool call's `content` blocks (text; a wire `diff` whose
`files` hold the before/after attachments and whose `title` is path-like → an ACP `diff` content
block built from those files, else its unified text, since the wire carries hunks only); interactive views →
their text plus "answer in a Sheavly UI" (ACP permission requests carry options, which a `choice`
on the `prompt` surface could map to once prompts exist). [prior: ACP tool call content types
`content`, `diff`, `terminal`, permission requests with options,
https://agentclientprotocol.com/protocol/v1/tool-calls ; ACP elicitation/forms not checked.] The
point: because `viewText` is normative, _every_ view has a faithful text form with zero
per-extension code, which is exactly what ACP needs.

---

## 13. The React web UI (`apps/web-ui`)

### 13.1 Placement and first version

- `apps/web-ui`, package `@sheavly/web-ui`, domain **generic** (it needs only `client`,
  `protocol`, `ui-runtime`, `ui-react`; proving a generic UI is itself valuable). New label
  `area/web-ui` (not `area/web`, which is `extensions/web`).
- v1 scope: connect to the always-on backend (through the gateway, §13.2); list conversations
  (`GET /conversations`, stored ones); open/resume one (`attachChannels` + `watchViews`); show the
  transcript (messages, reasoning collapsed, tool calls, sub-agent cards) **through the built-in
  presenters** (§15) and the framework's surfaces (transcript, status, panel, notification); send
  prompts (with attachments later); answer approvals (presenter → `choice` → harness action
  `answer-approval`); stop/close; usage in the status bar. No settings/setup UI in v1 (the
  terminal/`sheavly setup` remain).

### 13.2 Reaching the backend given no CORS [decide: a local gateway launched by `sheavly web`]

Options considered:

| Option                                                                                                                                                                      | Token in browser?                          | Backend change                                                                                                                                                           | Verdict                                                                                                    |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| A. Backend serves the bundle same-origin; browser holds the token                                                                                                           | yes (JS memory, or cookie auth in backend) | cookie auth + CSRF + own-origin allowance in the backend every client relies on; backend cannot depend on `apps/web-ui` (app→app), so it would serve a configured folder | later, for remote hosting                                                                                  |
| B. Page on another origin + CORS                                                                                                                                            | yes                                        | add CORS (explicitly refused by the current design)                                                                                                                      | rejected                                                                                                   |
| **C. Local gateway** (Node, in `apps/web-ui`, launched by `sheavly web`) serves the bundle and reverse-proxies `/api/*` to the backend, adding the bearer token server-side | **no**                                     | **none**                                                                                                                                                                 | **recommended**                                                                                            |
| D. Vite dev proxy only                                                                                                                                                      | no                                         | none                                                                                                                                                                     | dev convenience only; the same gateway is used in dev (proxying assets to Vite) so auth logic is identical |

Gateway design (security-critical, tested like `host-origin-check.test.ts`):

- Started by the launcher: `sheavly web [--port n] [--no-open]`. The launcher finds and **verifies**
  the server with the existing discovery + handshake (`verifyServer`), then calls
  `runWebUi({ server })`, a new `LAUNCHER_ENTRIES` entry of `@sheavly/web-ui` (reviewed edge, like
  the terminal's `chat/start.helper`). The token stays in the gateway process's memory; never
  written, logged, or sent to the browser.
- Binds `127.0.0.1` only, random port by default.
- **Browser authentication**: a per-launch 256-bit secret; the launcher opens
  `http://127.0.0.1:<port>/#code=<one-time code>` (a **fragment**: never sent in a request, not in
  server logs or Referer). The page POSTs the code to `/session` once; the gateway answers
  `Set-Cookie: sheavly_ui=<random session>; HttpOnly; SameSite=Strict; Path=/` and invalidates the
  code; the page immediately `history.replaceState`s the fragment away. (`__Host-` prefix needs
  HTTPS; on loopback HTTP we rely on Host checks + SameSite=Strict.) A new tab without a session
  shows "run `sheavly web` to open the UI" (no login form, no token entry).
- **Request checks before anything**: `Host` ∈ loopback names (DNS-rebinding defence, as the
  backend); for every non-GET (and every `/api/*`) request, `Origin` must equal the gateway's own
  origin and `Sec-Fetch-Site` (when sent) must be `same-origin`; session cookie required for
  `/api/*`; refusals are fixed-text `403`s.
- **Forwarding**: only `/api/*` → backend; strips `Cookie`, `Origin`, `Referer`; adds
  `Authorization: Bearer`; streams request and response bodies without buffering (SSE `QUERY
/subscribe`, `QUERY /live` frames, uploads); passes the backend's status/body; never forwards
  redirects; same body limits as the backend.
- **Response headers** on the app: `Content-Security-Policy: default-src 'self'; script-src 'self';
style-src 'self'; img-src 'self' blob:; media-src blob:; connect-src 'self'; frame-src 'none'
(or the embed sandbox, §16); object-src 'none'; base-uri 'none'; form-action 'self';
frame-ancestors 'none'; require-trusted-types-for 'script'`; `X-Content-Type-Options: nosniff`;
  `Referrer-Policy: no-referrer`; `Cross-Origin-Opener-Policy: same-origin`;
  `Cross-Origin-Resource-Policy: same-origin`; `Cache-Control: no-store` for `/api/*`.
- No token or session in `localStorage`/`sessionStorage`/URLs; the client in the page is
  `createClient({ url: new URL('/api', location.origin).href, gateway: true })`: the client's "no
  token, same-origin gateway" mode (no `Authorization` header at all; the URL is absolute, since a
  relative one cannot be parsed, and may carry the `/api` prefix).

### 13.3 Tooling

- **Vite** (MIT) + `@vitejs/plugin-react` (MIT) as **dev** dependencies; `react`, `react-dom`
  (MIT) as dependencies (walked by `scripts/licenses.mjs`; allowed). The gateway uses Node `http`
  or `@hono/node-server` (already used by the backend, MIT).
- Config as `vite.config.mjs` (JavaScript: not "TypeScript outside src", so no `NOT_SOURCE`
  exception), `index.html` at the app root, browser source in `src/` (`*.component.tsx` views,
  `*.utils.ts`, …), gateway source in `src/gateway/` with a Node tsconfig; browser tsconfig with
  `lib: ["DOM", "ES2023"]`. Two tsconfig projects, one workspace.
- Turbo: `build` runs `tsc -b` (gateway) and `vite build` (bundle into `dist/client`), outputs both.
  ESM throughout, Node 24 for the gateway, evergreen browsers (ES2022) for the bundle.
- Lint: the app's front-end rules come from its folder (`baseConfig`); add web rules (§18).
- Tests: vitest with `environment: 'jsdom'` for components (jsdom, Testing Library: MIT, dev);
  gateway tests on a real listening server (like the backend's).
- [inf] Not verified: whether `npm run new -- app web-ui` scaffolds a Vite-compatible layout,
  and whether the repo's knip/jscpd configs need entries for `index.html`/Vite entry points.

### 13.4 Images and attachments in the browser

Fetched through the gateway with the client's `download` (cookie session), checked to be
`image/png|jpeg|gif|webp` (never SVG), turned into `blob:` URLs, revoked on unmount. Downloads of
other files use the backend's `Content-Disposition: attachment` as is.

### 13.5 Markdown, links, text

The page never sets HTML: markdown arrives as core components (host-normalised, §4.6); React escapes
text; lint forbids `dangerouslySetInnerHTML`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
`document.write`, `eval`, `new Function`, `srcdoc` (except the embed component) in `apps/web-ui`.
Links: `rel="noopener noreferrer" target="_blank"`, and the destination host shown next to any
label that differs from the URL.

### 13.6 Client in the browser

`@sheavly/client` is fetch-based and mostly platform-neutral [code: no `node:` imports in
`packages/client/src` outside tests and `testing/`, except `node:util` in
`usage/watch-node-usage.helper.ts`]. Replace `isDeepStrictEqual` with a small structural compare
(or move it behind an injected equality) and add a test that bundles the client for the browser
(a guardrail that `packages/client/src` imports no `node:` module outside tests/testing).

---

## 14. Expressiveness: the 12 extensions and the built-ins, with no extension-specific UI code

Extended components are marked ⁺; `markdown` and an authored `diff` are normalised by the host
(§4.6) before they are stored. The last column is what a UI implementing **core only** shows.

| #   | Extension                     | Surface                                                      | Components                                                                                                                                                                                                                                         | Sources / actions                                                                                                | On a core-only UI                                                                                                                                                                   |
| --- | ----------------------------- | ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Browser with live view (#575) | panel (or transcript anchored to its `browser.session` node) | `section`(title=page title) › `row`⁺(`link` URL, `badge`⁺ loading) › **`media`**⁺(frames `browser.page`, poster, input) › `row`⁺(`button` Back/Reload, `form` URL field)                                                                           | `frames` source; `page-input` action takes `MediaInputBatch`; `navigate` action; origin approval via #343 prompt | stacked: URL link, "loading" text, the alt section with the poster image and "live view not available here", working Back/Go controls. Generic `media` replaces the custom renderer |
| 2   | Test runner                   | transcript (keyed `run`) + status                            | `progress`, `metric`⁺×2, `table`(name, duration, status `badge`⁺; row `button` "rerun"), `section` per failed test with `code` (stack) and `diff`⁺ (authored expected/actual)                                                                      | `rerun-failed`, `rerun` actions; `log` bound to the runner's `node-output`                                       | metrics as toned text lines; badges as toned text in cells; the diff as `code` (`diff` language). `append` rows as tests finish                                                     |
| 3   | Task board                    | panel                                                        | `columns`⁺(one per state) › `list` of `group`⁺ cards (`text`, `badge`⁺ assignee, `button`s "→ next state"/"close")                                                                                                                                 | `move-card`, `close-card`                                                                                        | one titled section per card, columns stacked; buttons work. Drag-and-drop is not available (§16)                                                                                    |
| 4   | Deploy status                 | panel + notification                                         | `tree`⁺(env › steps with `badge`⁺ state and `progress`), `kv`(version, commit, `link` dashboard), `confirm`(danger) › `button` "Promote to prod", `button` "Cancel"                                                                                | `promote`, `cancel`                                                                                              | the tree as nested sections and lists; confirm is core and must-honour everywhere                                                                                                   |
| 5   | Diff / code review            | transcript or panel                                          | `section` per file › `diff`⁺(authored before/after attachments, language) + `list` of comment `group`⁺s + `form`(comment) + `choice`(accept/reject hunk)                                                                                           | `comment`, `resolve-hunk`                                                                                        | each diff as `code` with the unified text and download links when cut; hunk actions by `choice` with the hunk id in `payload` work unchanged                                        |
| 6   | Settings form                 | panel                                                        | `form` from zod (`ui.form.fromZod`), `group`⁺(tone=warning) for restart notice                                                                                                                                                                     | `save-settings`                                                                                                  | the notice as a section with a warning-toned title                                                                                                                                  |
| 7   | Approval-like prompt          | prompt (#343)                                                | `text` message, `kv` details, `code`, `choice` or `form`                                                                                                                                                                                           | #343 answer route (harness action `answer-prompt`)                                                               | identical (core only). Fail-closed via presence                                                                                                                                     |
| 8   | Metrics dashboard with chart  | panel                                                        | `columns`⁺ › `metric`⁺×n; `chart`⁺(line, series); `table` top-N                                                                                                                                                                                    | `set-range` via `choice`                                                                                         | metrics as text lines, the chart as its table                                                                                                                                       |
| 9   | File tree / outline           | panel                                                        | `tree`⁺ (lazy `more` per directory), `selectAction`                                                                                                                                                                                                | `expand-dir`, `open-entry` (shows the file in a `code` view)                                                     | nested lists with "Show more" and "Open" buttons that send the node's id                                                                                                            |
| 10  | Long job with logs            | transcript keyed + status                                    | `progress`, `kv`(started, ETA), **`log`**(source `node-output` or `node-entries`, follow), `confirm` › `button` Cancel                                                                                                                             | `cancel-job`                                                                                                     | identical (core only). Log lines never travel through view updates                                                                                                                  |
| 11  | Notification / toast          | notification                                                 | `text` + tone; optional `button` "Open" (link to view/node)                                                                                                                                                                                        | optional                                                                                                         | identical; ttl-bounded                                                                                                                                                              |
| 12  | Chart                         | transcript                                                   | `chart`⁺(bar/line), caption                                                                                                                                                                                                                        | none                                                                                                             | its table (computed, not authored)                                                                                                                                                  |
| B1  | Tool call card (built-in)     | transcript (anchored to the agent's channel position)        | `section`(title: tool name + summary + state run; `progress` indeterminate while running) › `code`(input JSON, collapsed) › `log`(source `node-output` for `run_command`) / `markdown` result (normalised by the presenter) / `diff`⁺ (edit tools) | harness actions `cancel-node`, `message-node`                                                                    | identical except the edit diff as `code`. Presenter `presentToolCall(item)`                                                                                                         |
| B2  | Approval (built-in)           | prompt                                                       | `section`(title: tool) › `code`(command) › `list` concerns (warning-toned `text`) › `kv` "keeps" › `choice`(offered options; `skip_with_message` as a `form` with a text field)                                                                    | harness `answer-approval` (typed `approvalResponseSchema`)                                                       | identical (core only). The offered options come from the request; cut approvals offer skip only (as today)                                                                          |
| B3  | Sub-agent tasks tree          | panel / status                                               | `tree`⁺(nodes from the tree channel: title, kind `badge`⁺, state, status text; `more` → follow)                                                                                                                                                    | harness `cancel-node`, `message-node`, link to node                                                              | nested sections; until `tree` lands the presenter emits that core form itself. Presenter over `watchTree`                                                                           |
| B4  | File diffs (coding)           | transcript                                                   | `diff`⁺ per file, `section` per change set, `stats`                                                                                                                                                                                                | none                                                                                                             | `code` with the unified text. Today `apps/terminal/src/diff`; becomes the generic `diff`                                                                                            |
| B5  | Usage / cost                  | status + panel                                               | `metric`⁺(context %, cost), `table` per node, `progress`(context window)                                                                                                                                                                           | none                                                                                                             | metrics as text; until `metric` lands the presenter uses `kv`. Presenter over `watchUsage`                                                                                          |

Every row uses only catalogue components plus declared actions and sources. None needs the UI to
know the extension, and every row is usable on a core-only UI.

### 14.1 Sketch: the browser view (#575) in full, generic

```tsx
const Page = ({ title, url, loading, poster }: PageState) => (
  <section
    title={title || url}
    actions={[<button id="back" label="Back" action="navigate" payload={{ to: 'back' }} />]}
  >
    <row>
      <link to={{ url }} />
      {loading && <badge label="loading" tone="info" />}
    </row>
    <media
      id="page"
      source={{ kind: 'frames', stream: 'browser.page' }}
      poster={poster}
      alt={`Live view of ${title}`}
      aspect={{ w: 1280, h: 800 }}
      input={{
        action: { name: 'page-input' },
        events: ['pointer', 'wheel', 'key', 'text'],
        maxRate: 30,
      }}
    />
    <form
      id="go"
      fields={[{ kind: 'text', name: 'url', label: 'Address', format: 'url', required: true }]}
      submit={{ label: 'Go', action: { name: 'navigate' } }}
    />
  </section>
);

const view = context.ui.put({
  key: 'page',
  surface: 'panel',
  title: 'Browser',
  kind: 'browser.page',
  root: <Page {...state} />,
});
const frames = context.live.frames('browser.page'); // push screencast frames
context.ui.onPresence((p) =>
  p.components.has('media') ? closeHeadedWindow() : openHeadedWindowIfHeaded(),
);
```

Terminal: shows the title, URL link, "live view not available here" with the poster placeholder,
and the Back/Go controls, which work. Web: the live page, clickable and typeable.

---

## 15. Migrating built-ins (validation of the design; out of scope for the sub-issues except presenters for the web UI)

- **Presenters, not new wire data.** The harness's own entities are already typed on the wire
  (items, approvals, nodes, usage). Turning them into views on the server would duplicate every
  tool call into the views channel. Instead, `@sheavly/ui-runtime/presenters/` holds pure functions
  (`presentToolCall(item, ctx)`, `presentApproval(request)`, `presentNodeTree(tree)`,
  `presentUsage(usage)`, `presentMessage(item)`) **written with the same `@sheavly/ui` builders**
  extensions use, producing views with owner `harness` and a closed harness action table
  (`answer-approval`, `cancel-node`, `message-node`, `stop`, `answer-prompt`, §7.1). Their output
  goes through the same `normaliseView` (§4.6) in the client, so a presented message's markdown
  reaches the UI as core components like an extension's. This satisfies "built-ins use the same
  API" at the level that matters to a UI author (same catalogue, same builders, same runtime),
  while the typed data stays typed for ACP, the model and replay.
- **Stated honestly: who gets the built-ins for free.** UIs built on the reference runtime
  (`@sheavly/ui-runtime`, any JavaScript UI) get the built-ins for free: zero built-in-specific UI
  code. A UI that does not use the reference runtime (a native or non-TypeScript UI) must
  reimplement the presenters, including markdown for messages, from this section and their
  conformance fixtures; it does not get them by implementing the catalogue alone. A later issue
  may move the presenters host-side as views owned by `harness`, which would make the built-ins
  free for every UI at the cost of duplicating presentation into the views channel; that is not
  part of this plan. Either way the typed wire data (items, approvals, nodes, usage) stays the
  source of truth, and presenters only derive views from it.
- **Presenters use what exists when they land.** The first presenters use core components only
  (the task tree as nested sections, usage as `kv` and `progress`); each extended component's issue
  that a presenter benefits from (`tree`, `metric`, `diff`) updates that presenter in the same PR.
- **Extension-owned built-ins** (coding's file diffs, agents' sub-agent reports) can move to
  `context.ui` like any third party: coding would `put` its diff view anchored to the tool call.
- **Tool-declared presentation** (later): a tool contribution may declare `present(input, result)`
  producing a view (run host-side), so third-party tools get rich cards like built-ins.
- **Migration path per built-in** (each its own later issue): (1) presenter lands in ui-runtime
  with conformance fixtures; (2) web UI uses it from day one; (3) the terminal swaps its bespoke
  renderer for the presenter + Ink catalogue behind a flag, compares `npm run replay` output on
  stored conversations, then removes the old path. Approvals keep their typed answer route;
  only their presentation moves.
- Checks done against the catalogue: tool call (B1), approval (B2), tasks tree (B3), diffs (B4),
  usage (B5) in §14 all fit core components (with extended ones where available) plus the closed
  harness action table.

---

## 16. What is impossible without UI code, and why that is acceptable

**Impossible with the catalogue (by design):**

1. Bespoke interaction models: free drawing, WYSIWYG/rich-text editing, collaborative cursors,
   drag-and-drop between arbitrary targets, custom gestures, games, 3D.
2. Low-latency closed loops below the action round trip (~tens of ms locally): media input works
   for browsing, not for twitch interaction.
3. Pixel-exact branding, custom typography, animation.
4. Audio/video playback with codecs (frames are images), maps with tiles, PDFs rendered as pages
   (an attachment link is offered instead).
5. OS/editor integration intents (open a file in the editor at a line): `file:` links are not in
   the catalogue (generic packages know nothing about files); a coding UI may add a coding-domain
   link target later.

**Why acceptable.** The catalogue's job is a floor that is _usable everywhere_ (including an
80-column terminal and an ACP editor) and _native-feeling_ in each UI. The listed cases are rare
for an agent harness, and each would force every UI (including the terminal) to ship a
sub-application. Coding (the killer use) is covered: diffs, code, logs, trees, tables, forms.

**The generic sandboxed escape: `embed`** (extended, _proposed_, web UIs only):

- `document` is HTML (inline ≤ 48 KiB, or an attachment). The web UI renders it in
  `<iframe sandbox="allow-scripts" srcdoc>` (no `allow-same-origin`: an opaque origin with no
  access to the page, cookies or storage), with a CSP `<meta>` the UI prepends:
  `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:`
  (no network: nothing can be fetched or exfiltrated, no tracking). No popups, no top navigation,
  no forms.
- A tiny postMessage bridge: the embed may `invoke(action, payload)` only for actions listed in
  `bridge.actions` (owned by the same extension, never `danger` ones); the UI receives `data`
  updates from view patches and posts them in. Rate-limited.
- **Required `fallback`** (a core tree): the terminal, ACP and any UI that does not implement
  `embed` show it. The host refuses an `embed` without one.
- Off by default in v1 (a UI setting enables it) until it has had a security review; it is
  proposed, so extensions must opt in by manifest.

This keeps the governing rule: even the escape hatch is generic (no per-extension UI code), and
every extension still works everywhere via its fallback.

---

## 17. Composition and reuse without UI code (B): decision

- **v1: author-side composition only.** JSX function components and plain functions returning
  trees _are_ reusable components (§10.3): parameterised, typed, testable, shareable as npm
  packages. The UI never sees them: it gets catalogue trees. Zero protocol cost, zero UI cost.
- **Later (reserved): static templates** `ui.components: [{ name, params (JSON-schema subset),
tree with { $param } / $each / $if }]` in a static file. With host normalisation (§4.6) they
  would be expanded by the host at write time like markdown, so no UI would implement them; the
  cost is an expression language in the host, with its own caps and security review. Worth it
  when (a) content-only extensions without code arrive (#106), or (b) installers want to preview
  views before activation (#332). None is pressing in v1 (decided, §20). The authoring type `use`
  is reserved so it is additive; it would never appear on the wire.

---

## 18. Guardrails (enforced mechanically, each with regression tests)

Ids refer to the #342 sub-issues.

| Constraint                                                                                                                  | Enforcement                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Lands in                                   |
| --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| Every catalogue entry has a wire schema, a tier, `status`/`since`, and (core) a `viewText` rule or (extended) a degradation | `CATALOGUE satisfies Record<ComponentType, Entry>` + a protocol test iterating `CATALOGUE`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | U1                                         |
| Catalogue changes (schemas, degradation, SGR, normalisation rules) are versioned                                            | contract snapshot + `CATALOGUE_CHANGELOG` entry test (minor bump, status)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | U1                                         |
| The SGR rule is the one in the spec                                                                                         | table-driven fixtures for every step of §6.1, exported for conformance                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | U1                                         |
| A conversation channel cannot land without opened/closed, snapshot and fold rule                                            | test derived from `CONVERSATION_CHANNEL_NAMES`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | U2                                         |
| The wire never carries authoring shapes                                                                                     | test: `normaliseView` output always parses with the wire schema and the wire schema rejects `markdown`, authored `diff` and raw log lines; golden fixtures pin normalisation output per catalogue minor                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | U3 (log lines), U15 (markdown), U22 (diff) |
| Extensions cannot name harness actions or other extensions, and are held to their manifest                                  | host stamps owner; tests for forged owner/action refusal; manifest drift checks extended to `ui`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | U4                                         |
| Every catalogue entry has at least one conformance fixture                                                                  | coverage check from `CATALOGUE` against the fixtures' `covers`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | U6 (then every issue adding an entry)      |
| Every UI implements every core component                                                                                    | `Catalogue<Out>` type requires all core keys; capabilities derived from keys                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | U6                                         |
| Must-honour semantics are components                                                                                        | review-only, plus a test that the fallback never renders an unknown container's children                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | U6                                         |
| `ui-runtime`/`ui-react` stay transport- and DOM-free                                                                        | layout/imports: no `@sheavly/client`, `react-dom`, `ink`, `node:` imports                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | U6, U7                                     |
| Terminal views print only escaped text                                                                                      | a narrow branded `SafeText` type (terminal-only) produced by `plainTerminalText`, required by the view primitives' text; `harness/no-safe-text-cast`, `harness/no-trusted-safe-text`, `harness/no-view-ink-text`, `harness/no-view-ink-input`, `harness/no-view-output` and `harness/no-view-imports` confine the cast, the unescaped maker, Ink's `<Text>`, input, output (`process.stdout`, `console`) and the names a view imports in `apps/terminal` (`safe-text-confinement.test.js`); the views' primitives also show blank-drawing and lookalike characters and cap combining marks. Residual, review-only: a component can still draw an unescaped string by a route no rule sees (a cast through an alias, a value typed `any`, a `<Text>` in a file on the list) | U8                                         |
| A degraded interactive component dispatches as the authored one                                                             | runtime test over every extended entry with an action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | U10 (rule), U21 (tree)                     |
| Client stays browser-safe                                                                                                   | test: `packages/client/src` (non-test) imports no `node:` module                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | U13                                        |
| No HTML injection in the web UI                                                                                             | lint (`no-restricted-syntax`/properties for `dangerouslySetInnerHTML`, `innerHTML`, `srcdoc` outside the embed component, `eval`, `new Function`, web storage) with RuleTester cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | U13                                        |
| Gateway never forwards without its checks                                                                                   | `gateway-origin-check.test.ts` over every route class (like `host-origin-check.test.ts`)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | U13                                        |
| Presenters are pure and use only the public builders and the closed harness action table                                    | import check + a test that every emitted harness action is in the table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | U16                                        |
| No UI code names an extension                                                                                               | repo test over `apps/*/src` view code, names derived from `extensions/*` manifests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | U17                                        |
| `jsx-runtime` export exception is the only one                                                                              | exports rule allow-list entry with a test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | U18                                        |
| Sheavly JSX vs React JSX per workspace                                                                                      | lint check of `jsxImportSource` in tsconfig against dependencies                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | U18                                        |
| Every extended component degrades to core only, in finitely many steps                                                      | test resolving every extended fixture with core-only capabilities                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | U19                                        |
| Every UI passes conformance with no overrides; one React major                                                              | a repo test that every app depending on `@sheavly/ui-runtime` runs `runConformance` and resolves the same React major                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | U29                                        |

---

## 19. Rejected alternatives

- **Per-extension custom renderers as the escape hatch** (the earlier proposal): violates the
  governing requirement; every UI would need code per extension to make it usable. Kept only as
  override.
- **`view` field on `extension_event`** (the earlier proposal's choice): tree entry cap (16 KiB),
  no snapshot of current state, every tree subscriber pays for views. Replaced by the views
  channel.
- **JSON Patch updates**: see §5.4.
- **A2UI-style flat component map + data model bindings**: more compact for data-heavy views, more
  concepts for every runtime, validity depends on bound data; reserved as a possible `bind` later.
- **MCP Apps / HTML as the baseline** [prior, https://modelcontextprotocol.io/extensions/apps/overview]:
  cannot render in a terminal or ACP; every host needs a sandbox and bridge. Kept as `embed`.
- **Host-side downgrade per subscriber (N2)**: makes the host a renderer, breaks replay and
  multi-UI. Only the host-filled `fallback` for post-1.0 components (computed once, stored, the
  same for all) is kept.
- **Runtime inside `@sheavly/client`**: then the React binding could not be a package (transport
  rule) and would be duplicated in two apps.
- **Backend serving the web UI with cookie auth now**: puts browser auth/CSRF into the API every
  client relies on; the gateway keeps the backend unchanged. Revisit for remote hosting.
- **Frames over the JSON SSE subscription**: base64 overhead and head-of-line blocking with
  durable entries; a dedicated binary route with latest-wins is simpler to bound.
- **Markdown/diff/SGR handled per UI**: three parsers, three security surfaces per UI.
- **Markdown and diffs normalised in the client runtime**: done once for TypeScript UIs,
  but every non-TypeScript UI would need a markdown parser and a diff algorithm that match ours
  exactly, and a parser change would alter how stored conversations replay. Normalising on the
  host at write time (§4.6) costs bounded host CPU and makes the stored entry the exact thing every
  UI draws.
- **`markdown` kept on the wire, already normalised** (a `markdown` component carrying its
  expanded children): it would add a wire type whose only meaning is "a stack", and tempt UIs to
  re-render the source. The expansion is a plain `stack`; the author's `id` and `alt` are kept on it.
- **Stripping escapes from bound sources on the server**: needs a second stored copy of command
  output or a per-subscriber transform of a shared channel, and loses meaningful colour; the
  normative SGR rule (§6.1) is small instead.
- **A large core (24 components)**: every UI pays for components that degrade
  mechanically; a 16-component core with a degradation table lets a new UI start sooner with no
  loss of function.
- **Host-side presenters now** (built-ins as `harness` views on the views channel): free built-ins
  for non-reference UIs, but duplicates every tool call into a second stored form; left to a
  later issue (§15).

---

## 20. Decisions and open questions

**Decided**:

1. **DECIDED: a new `views` conversation channel**, snapshot + entries, stored and replayed;
   `extension_event` stays unchanged (§5.1).
2. **DECIDED: packages** `@sheavly/ui` (authoring and normalisation), `@sheavly/ui-runtime`,
   `@sheavly/ui-react`, and the app `apps/web-ui`; labels `area/ui`, `area/ui-runtime`,
   `area/ui-react`, `area/web-ui` are created by hand before the issues are posted.
3. **DECIDED: a smaller core (16) with a richer extended tier**, each extended component with a
   normative degradation to core (§4.3, §4.4). A new UI can start with core only.
4. **DECIDED: normalise on the host, not in every runtime**: markdown, authored diffs and inline log
   lines are turned into wire components at write time; the wire carries core and extended trees
   only; `markdown` is authoring-only, not a wire type (§4.6). Bound live sources stay raw and the
   SGR rule is normative (§6.1).
5. **DECIDED: built-ins through client-side presenters** in `@sheavly/ui-runtime` (owner
   `harness`, closed harness action table), stated honestly: free for UIs on the reference runtime,
   to be reimplemented by others, or moved host-side by a later issue; typed wire data stays the
   source of truth (§15).
6. **DECIDED: live frames as an unstored binary stream** (`QUERY /live`, latest-wins), status
   `proposed`, posters as the replayable record; the one documented replay gap (§6.3).
7. **DECIDED: `embed` designed now, built last, off by default** (§16).
8. **DECIDED: static templates deferred**; JSX function components cover reuse; `use` reserved (§17).
9. **DECIDED: builders first, JSX on top** (§10.2, §10.3).
10. **DECIDED: a React web UI is part of this work** (`apps/web-ui`, §13).
11. **DECIDED: the framework is the goal for the whole harness**; built-ins migrate onto it later,
    each in its own issue (§15).
12. **DECIDED: #342 is rewritten as the umbrella** under #335, with the sub-issues listed in it;
    **#343 is re-pointed** (blocked by the catalogue issue U1 and the presence issue U25 instead of
    all of #342); **#575's live view is re-pointed** (blocked by the live frames and media issues,
    no custom renderer; its tools stay unblocked).
13. **DECIDED: a thin vertical slice first**: Milestone 1 ends with an extension's live, updating
    view drawn in the terminal; then the web UI, then rich and live components (the #342
    sub-issues).

**Still open** (each with a recommendation):

14. **Web UI reachability: local gateway launched by `sheavly web`** (token never in the browser,
    backend unchanged, one-time fragment code → HttpOnly SameSite=Strict session cookie). Recommend
    yes; backend-served UI later for remote hosting. The sub-issues assume it (U13).
15. **Must-honour `confirm` as a UI courtesy vs host-mediated**: recommend `confirm` (UI gate) for
    convenience and #343 prompts for anything that must be recorded and enforced.
16. **One React major across apps**: recommend a guardrail that `apps/terminal` and `apps/web-ui`
    resolve the same React (the shared binding requires it); planned in U29.
17. **Coding-domain link targets** (`file:` with line): recommend not in the generic catalogue; a
    coding UI may add a coding-only target later.
18. **Markdown parser**: recommend `mdast-util-from-markdown` with the `micromark` GFM extensions
    (MIT, pure ESM, no HTML output) for `@sheavly/ui`; to confirm in U15 against the licence
    script and bundle size.
19. **#343's terminal criterion** ("the terminal can show and answer one") also needs the
    terminal's interaction (U11); recommend adding U11 to #343's blocked-by, beyond U1 and U25
    (the #342 sub-issues, "Changes to existing issues").

---

## 21. Honesty: verified, inferred, not checked

**Verified in the code**: everything marked [code] in §2.1, the transport rule and its message,
package naming rule, `.tsx` = `component` kind, the licence script's scope (runtime closure only),
`LAUNCHER_ENTRIES`, `area/web` existing for `extensions/web`, the `byte` cursor taking no extension
entries, extension events on the tree channel, `MAX_TREE_ENTRY_CHARS` 16,384 and
`MAX_CHANNEL_ENTRY_CHARS` 65,536, conversation-wide `order` stamps, the backend's Host/Origin/no-CORS
rules and download headers, the action route's limits and errors, `node:util` in the client, React
19 + Ink 8 in the terminal, issues #335/#341/#342/#343/#57/#107/#574/#575 bodies.

**Verified additionally**: the usage channel is written in `@sheavly/runtime`
(`nodes/usage-channel-writer.service.ts`), its snapshot is served by `@sheavly/host`
(`conversations/conversations.service.ts`), stored conversations reopen through
`host/src/conversations/stored-conversation.helper.ts`, and `subscription.utils.ts` switches
exhaustively over `CONVERSATION_CHANNEL_NAMES` (a new name fails the type check until handled);
`RESERVED_EXTENSION_NAMES` lists the channel names, so `views` must be added there. The current
area labels and the blocked-by of #343 and #575 were read with `gh`.

**Inferred, to verify in the first issue that touches it**: that the runtime's channel machinery
can host a third conversation channel the way it hosts `usage` without changes to
`@sheavly/storage` (its `channel-set` test suggests channel names are generic there); that `QUERY /subscribe` can carry a new channel
name and an optional `ui` body field without breaking older clients (they use `z.object`/strict
schemas: check); that coalescing fits the synchronous emit sink; the exact budget accounting; that
`npm run new -- app web-ui` produces a layout Vite can use; that knip/jscpd need entries for the
web app; the Ink `<Static>` commit policy for live views (the terminal's react-screen code was not
read); whether `extension_event` entries are cut at the 16 KiB tree cap or refused.

**Not checked (additional)**: that `diff` ^9's `structuredPatch` honours `maxEditLength` and `timeout`
(jsdiff documents them for its diff functions; confirm in U22); the markdown parser's output
stability across patch versions (pin it, and the golden fixtures of §18 catch drift); host CPU
figures for normalisation (no measurement; the caps bound it by construction).

**Not checked**: ACP elicitation/forms support; Ink 8's exact React peer range; Vite's current
major and its own Host/allowedHosts defaults (the gateway does not rely on them); browser support
for `QUERY` as a fetch method through the gateway (same-origin, should be fine: method tokens are
allowed for same-origin fetch, but untested); Adaptive Cards/Block Kit details beyond the earlier
proposal's citations; the `@earendil-works/pi-tui` dependency's role in the terminal.
