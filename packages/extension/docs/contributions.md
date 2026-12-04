# Settings and hook order

Two things an extension says about itself that the host acts on: which settings it reads, and where
its hooks go among the run's other hooks. The tools, hooks and work kinds an extension contributes
must also be named in its manifest's `tools`, `hooks` and `workKinds`, or its activation fails
(see [manifest](manifest.md)), exactly or by a wildcard entry such as `project-hooks.*` for names
only known at run time; a placed hook is named by its inner hook. The `events` (each kind listed
exactly in `emits.events`) and `notices` (topics in its own namespace, with
`emits.modelFacingNotices` set) it returns are held to the manifest the same way; with their
`data` schemas they say what its `context.emit` may send. The `attachmentTypes` it returns (see
[Attachment types](#attachment-types)) are held to the manifest's `attachmentTypes` too.

The `nodeKinds` (`{ kind, version, schema, cursor? }`, each `kind` declared in `workKinds`) and
`entries` (`{ type, version, schema }`, each `type` listed in `emits.entries`) it returns are
checked and recorded the same way: undeclared, outside the namespace, repeated or with a version
that is not a positive safe integer, a `schema` that is not a zod schema (an object with a
`safeParse` function, so a second copy of zod passes; this holds for events and notices too), or a
`cursor` other than `sequence` (the default) or `byte` (the protocol's cursor kinds), fails the
activation. A version, schema or cursor changed after the check raises
`ExtensionContributionChangedError`, so an item must hand the host the same schema every time it is
read (a schema built once, not a getter that builds a new one on each access).
`ActivationResult.contributions.nodeKinds` and `.entries` hold the recorded
names, versions and cursors, and two extensions bringing one name collide
(`ContributionCollisionError` naming both). A work kind's `completion` must be `finite` or
`service` and, like the rest, may not change after the check. An extension starts a node of a kind
it contributed through the `background-tasks` scope, which needs a work kind of the same name
(see [node kinds](node-kinds.md#starting-a-node)); stopping the extension does not cancel it. What
the host recorded of a node kind (its version, schema and cursor) and of an entry type (its
version and schema) is what checks a node's `data` and the entries written with `emit.entry`, never
the item the extension still holds. An entry type named `opened` or `closed` cannot be listed in
`emits.entries` (not `<extension>.<name>`), and contributing one fails the activation.

## Attachment types

A file format is an extension's to add, never the core's (the core knows images only, because
models see them natively). `activate` returns `attachmentTypes: AttachmentType[]`
(`@sheavly/core/attachment/attachment.types`), each named `<extension>.<name>` and listed exactly in
the manifest's `attachmentTypes`:

```ts
{
  name: 'pdf.document',
  mediaTypes: ['application/pdf'],
  inspect: (file) => ({ pages: countPages(file.bytes) }), // throws AttachmentError when not a PDF
  toText: async ({ bytes, signal }) => extractText(bytes, signal), // optional
}
```

- `inspect` runs before anything is stored, on bytes a caller sent: it checks they are the file
  their media type says (never trust the name or the declared type), bounds its work, and returns
  the few facts to keep with the reference. `toText` is how a model that cannot take the file as
  it is reads it; it gets an abort signal and a copy of the bytes, and the loop caps what it
  returns and how long it runs (see the core's [attachments](../../core/docs/providers.md#attachments)).
- The host checks the name against the manifest, reads it and the media types once and hands the
  run its own frozen copy. A name, list or media-type list changed after the check fails the
  extension (`ExtensionContributionChangedError`), and two types taking one media type collide
  (`ContributionCollisionError`, naming both extensions).
- `ActivationResult.contributions.attachmentTypes` holds them in activation order; the app builds
  the run's `AttachmentTypes` registry from them and the core's image type, so a run understands
  exactly the formats its extensions bring.
- First-party attachment types: `text-files.text` (`extensions/text-files`: plain text, Markdown,
  CSV, TSV, JSON and NDJSON, checked as strict UTF-8 and read as text). It is the worked example
  of a type with no dependency: see its [design](../../../extensions/text-files/docs/design.md).
  And `pdf.document` (`extensions/pdf`: PDF files, read as the document's text), the worked
  example of a complex format with a third-party library: it parses in a worker thread with a
  heap limit and a deadline, because `toText` must not hold the event loop and a hostile file must
  not take the server down. See its [design](../../../extensions/pdf/docs/design.md).
  And `spreadsheet.workbook` (`extensions/spreadsheet`: Excel `.xlsx` workbooks, read as their
  cell contents), the worked example of a complex format with **no** dependency, read by a bounded
  reader of its own over `node:zlib`, in the same worker pool. Both run their parses in the
  process's one `WorkerPool` (`packages/worker-pool`), so the bound on workers is global whatever
  the formats; a format never starts a thread of its own (`harness/no-direct-worker`). See its
  [design](../../../extensions/spreadsheet/docs/design.md) and
  [the pool's](../../worker-pool/docs/design.md).
- Tests build one with `fakeAttachmentType({ name, mediaTypes })`
  (`@sheavly/extension/testing/extension.fake`); `fakeExtension` declares the names a
  `contributes.attachmentTypes` holds.

## System-prompt sections

An extension can put text in the system prompt. `activate` returns
`instructions: [{ name, text }]` (`InstructionContribution`), next to its tools and hooks.

- **Declared and granted.** Each `name` is listed in the manifest's `instructions`, and the
  manifest lists the `system-prompt:extend` grant; otherwise the activation fails
  (`ExtensionUndeclaredError`, `use: 'instruction'` for a name, `use: 'grant'` for the grant). A
  declared name may go unused. See [manifest](manifest.md#the-system-prompt-grants).
- **Order.** `ActivationResult.contributions.instructions` holds the sections of every extension
  in activation order (dependency order, then the order given), and an extension's own in the order
  it returned them. Two sections with one name, from two extensions or one, collide
  (`ContributionCollisionError`, naming both extensions).
- **No header.** The host adds no heading, label or separator to a section: the extension writes
  its own heading in `text`, and what it wrote is what is held, byte for byte. Putting sections
  into the prompt (and how they are joined) is the caller's job; this package only merges them.
- **The cap.** `text` must be a non-blank string of at most `MAX_INSTRUCTION_CHARS` (4000)
  characters (`@sheavly/extension/instructions/instructions.constants`). An empty, blank or
  non-string text, or a longer one, fails the whole extension with an `ExtensionInstructionError`
  naming the extension, the section and the cap; none of its sections is merged.
- **Frozen copies.** The host reads each name and text once at the check and holds its own frozen
  `{ name, text }` copy in a frozen list. Changing the extension's own objects or array afterwards
  changes nothing the host holds; changing them before the merge, while others activate, fails the
  extension (`ExtensionContributionChangedError`).
- **What is enforced where.** The host enforces the grant, the declared name, the cap, the
  collision and the copy at run time, each on the one read it takes of the extension's list (a
  getter or proxy that answers differently on a later read decides nothing). The only lint is
  `harness/prompt-location`, which wants authored model text in a `*.prompt.ts`. The text's
  **content** is review-only: it is the system prompt, so a section is the most trusted text an
  extension can write. Also review-only, because the rule does not flag them:
  `Object.assign({ name }, { text: '...' })`, a section array held in a class field,
  `c.baseInstructions = '...'` assigned onto a `Contributions` variable and
  `{ name, get text() { return '...' } }`. This is least privilege, not a sandbox.

### Replacing the generic base

`baseInstructions: string` replaces the generic base of the system prompt only: other extensions'
sections and the app's own instructions still follow it. It needs the `system-prompt:replace`
grant and no manifest name (it is one slot); without the grant the activation fails with an
`ExtensionUndeclaredError` (`use: 'grant'`). It is held to the same text rules and cap as a
section (a blank replacement would silently drop the core guidance, which is the app's choice and
not an extension's), read once and kept as the string. The 4000-character cap applies to a
replacement too, so a replacement cannot carry the host's own generic base (about 34 KB): it is
meant for a short base, and an app that needs a long custom base sets `baseInstructions` itself. At most one extension per run may contribute
it: a second one fails with a `ContributionCollisionError` naming both, in either order. The
merged value is `contributions.baseInstructions` (`undefined` when none). The replacement text
IS the model's base prompt, and its content is review-only: the host's own base prompt has a
recorded review (`npm run lint:prompt`) that an extension's replacement skips. When the app passes
its own base explicitly, the app's base takes precedence over an extension's replacement.

The app, not the extension, decides what reaches the prompt: its `omitInstructionSections` option
(`HarnessOptions`) leaves out a section by the name the manifest declares, or the replacement by
the reserved name `BASE_INSTRUCTIONS_SECTION` (`instructions.constants`), and always wins. The
option itself is not reachable by an extension, and a name nothing contributed fails the run. This
is the app choosing what its own prompt holds, least privilege, not a sandbox: the extension still
runs. The option controls only the declared instruction sections. An extension's tools, hooks,
notices and any section whose name the app does not know are not covered, and an extension can
still infer an omitted section from the composed text: to remove an extension's influence, leave
the extension out.

That name is **reserved**: a section cannot be called `baseInstructions`, because the app uses that
label to omit the replacement, and a section with the same label could not be told apart from it
(omitting one would drop both, and a typo's "Available" list would hide the clash). The host
refuses such a section at activation with an `ExtensionInstructionError` (`problem: 'reserved'`),
and the manifest schema refuses the label in `instructions`. The label stays valid as the
replacement slot itself, under `system-prompt:replace`.

## Settings

A setting is a static declaration in the extension's manifest, like `name` and `dependsOn`, so the
host can check the user's values before anything activates.

- The manifest's `settings` lists `{ name, type, default, description, scope, restricted }`
  (the last two optional: see [manifest](manifest.md#settings)). The name is
  `<extension>.<setting>`, each part lowercase words joined by hyphens, and its prefix is the
  manifest's `name`; `type` is `string`, `number` or `boolean` and `default` has that type
  (see [manifest](manifest.md)).
- `settingKey({ manifest, name, type })` makes the typed `SettingKey<T>` for a declared setting;
  its default and description are the manifest's and `type` is checked against the declared one,
  or an `ExtensionDefinitionError` is thrown. `defineExtension` derives `Extension.settings` from
  the manifest.
- The extension reads its keys in `activate` with `context.settings.get(KEY)`: the user's value if
  the host was given one, otherwise the default. Reading a key the extension did not declare
  throws an `ExtensionSettingError`.
- The app passes the user's values by setting name in `ExtensionHostOptions.settings`. At
  construction (`assertSettings`) the host throws when a value's name is declared by no extension
  (a typo must not pass silently) or when its type differs from the declared one
  (`ExtensionSettingError`). Two extensions cannot declare one name: a setting name starts with
  its extension's name, and extension names are unique.
- `ActivationResult.settings` lists a `SettingInfo` (extension, name, description, default, value,
  source, scope, restricted) for each setting of the extensions that activated, for a UI to show.
  `source` is the layer the value came from (`ExtensionHostOptions.settingSources`, `default` for a
  name it does not list). The values come from layers: see
  [lifecycle](lifecycle.md#where-setting-values-come-from).

## Hook order

Hooks run in the order the host merges them. A hook is contributed bare, which keeps activation
order, or placed with `placeHook({ hook, before, after })`, where `before` and `after` name other
hooks by `hook.name`.

`mergeContributions` orders the merged hooks (`orderHooks`):

1. Start from activation order (extensions in dependency order, an extension's hooks in the order
   it returned them).
2. Satisfy the constraints by changing that order only as far as they need: the hook that is
   placed moves, to just before the hook named in `before` or just after the one named in
   `after`, and the hooks between them stay where they were. (A topological sort that takes, of
   the hooks free to go, the one needed earliest; a hook placed `before` another is needed as
   early as the place the named hook originally was in activation order. If that hook is itself
   placed `after` something, it ends up later and the placed hook does not follow it: with `a`
   placed `after` `c` and `x` placed `before` `a`, `a, b, c` becomes `x, b, c, a`.)
3. A constraint naming a hook that is not in the run is ignored: the other extension may not be
   loaded.
4. A cycle, or a hook constrained against itself, throws a `HookOrderError` naming the hooks
   involved. Two hooks with one name still throw a `ContributionCollisionError`.

Hooks an extension shares with sub-agents through the agents extension's `SUB_AGENTS.share({ hooks })`
are not placed: they stay a plain list in the order the sharer gave them.

The `after` field a `Hook` itself carries is the loop's own ordering, applied when the run starts
and failing for a name the run lacks; `placeHook` is the tolerant form for hooks of other
extensions.
