# The manifest (`sheavly.json`)

Every extension ships a data-only `sheavly.json` at the root of its workspace
(`extensions/<name>/sheavly.json`). It is the single source for the extension's `name`,
`dependsOn` and settings, and it lists what the extension needs and does. Because it is data,
something can read it without running the extension: an installer can warn about what an extension
asks for before any of its code runs, and the host checks the extension's behaviour against it.

## The file

Strict JSON: no comments, no trailing commas, parsed with `JSON.parse`. Unknown keys are rejected
at every level, so a typo fails instead of silently declaring nothing. Only `name` is required;
every other field defaults to empty.

```json
{
  "$schema": "./sheavly.schema.json",
  "name": "notes",
  "dependsOn": ["files"],
  "services": { "requires": ["sessions"], "optional": ["outputs"], "provides": ["notes-store"] },
  "settings": [
    {
      "name": "notes.max-notes",
      "type": "number",
      "default": 50,
      "description": "How many to keep"
    }
  ],
  "tools": ["add_note"],
  "hooks": ["notes-instructions"],
  "instructions": ["notes-guidance"],
  "grants": ["system-prompt:extend"],
  "workKinds": ["notes.sync"]
}
```

| Field                         | Meaning                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `$schema`                     | Optional. The JSON Schema the file follows, so an editor validates it: `sheavly.schema.json` at this package's root.                                                                                                                                                                                                                                                                                      |
| `name`                        | Required. Unique, kebab-case (`EXTENSION_NAME_PATTERN`).                                                                                                                                                                                                                                                                                                                                                  |
| `dependsOn`                   | Extension names (kebab-case) that activate first and whose services become readable. No duplicates, not the extension itself.                                                                                                                                                                                                                                                                             |
| `services.requires`           | Service names (kebab-case, as in `defineService('name')`; never a `*`) the extension reads with `services.get`. It cannot activate without them.                                                                                                                                                                                                                                                          |
| `services.optional`           | Service names it reads with `services.find`. A name is not both required and optional.                                                                                                                                                                                                                                                                                                                    |
| `services.provides`           | Service names it gives with `services.provide`.                                                                                                                                                                                                                                                                                                                                                           |
| `services.grants`             | Optional. An object from a service this extension provides to the `<noun>:<verb>` grants that service understands (`{ "sub-agents": ["sub-agent:share"] }`); keys must be in `services.provides`. See [`services.grants`](#servicesgrants).                                                                                                                                                               |
| `settings`                    | `{ name, type, default, description, scope, restricted }` per setting. `name` is `<extension>.<setting>` and its prefix is the manifest name; `type` is one of the [setting types](#setting-types) (`string`, `number`, `boolean`, `string-list`), and `default` has that type. `scope`, `restricted` and the refused credential-looking names: see [Settings](#settings).                                |
| `tools`, `hooks`, `workKinds` | The names the extension contributes (`Contributions.tools[].name`, `hooks[].name`, `workKinds[].name`; a placed hook by its inner hook's name). No duplicates. A declared name may go unused: an extension can contribute some only under options. An entry ending in `*` is a [wildcard](#wildcards-names-not-known-in-advance).                                                                         |
| `instructions`                | The names of the system-prompt sections it may contribute (`Contributions.instructions[].name`), by exact name: no `*`, no duplicates, and not `baseInstructions`, which is reserved for the replacement base (the app uses it to omit the replacement). A declared name may go unused. Contributing any needs the `system-prompt:extend` grant; see [`system-prompt:extend`](#the-system-prompt-grants). |
| `attachmentTypes`             | The attachment types it may contribute (`Contributions.attachmentTypes[].name`), by exact name `<extension>.<name>`: inside the extension's own namespace, no `*`, no duplicates. A declared name may go unused. See [Attachment types](contributions.md#attachment-types).                                                                                                                               |
| `attachmentFitters`           | The attachment fitters it may contribute (`Contributions.attachmentFitters[].name`), by exact name `<extension>.<name>`: inside the extension's own namespace, no `*`, no duplicates, not the core's. A declared name may go unused. See [Attachment fitters](contributions.md#attachment-fitters).                                                                                                       |
| `grants`                      | Optional. `<noun>:<verb>` capabilities (lowercase kebab parts, one colon, no duplicates) it asks of the host's per-extension services; see [`grants`](#grants).                                                                                                                                                                                                                                           |
| `emits`, `serves`             | Both are enforced (see below): `emits` for events, notices and entry types, `serves.actions` for the actions it serves to a UI.                                                                                                                                                                                                                                                                           |
| `ui`                          | What it may show: `{ views, surfaces, streams, proposed }`, all lists defaulting to empty. See [`ui`](#ui).                                                                                                                                                                                                                                                                                               |

Every list rejects a repeated name, and the schema reports where: `tools[2]`, `settings[0].default`.

A `workKinds` entry must be inside the extension's own namespace, as `settings`, `emits.events` and
`serves.actions` are: `lint.check` for an extension named `lint`. `other.check`, `check`, `lint`
and `linting.check` (the name only starts with the extension's) are refused, each as
`"<name>" must start with "lint."`. For a wildcard entry the text before the `*` must start with
`<extension>.`, so `lint.*` is fine and `other.*`, `*.check`, `lint*` and a bare `*` are refused.

A work kind becomes a node kind, so it is named as one, `<extension>.<name>`, with the protocol's
rule for each part (lower-case words joined by hyphens): `lint.check` and `lint.deep-check` are
fine, `lint.`, `lint..x`, `lint.Check`, `lint.x_y`, `lint.x.y` and a name with a space or a
control character are refused. A wildcard's prefix is checked the same way: `<extension>.` and then
any number of such words, each followed by a dot (`lint.`, `lint.deep.`), so `lint..*` and
`lint.A.*` are refused. A shape refusal says so without repeating the entry, and the path names
which one; a message that does repeat an entry shows it with control characters replaced and cut
short.

The manifest's `name` must not be `agent`, `command`, `service`, `tree` or `usage`: those belong to
the harness's own node kinds and channels, and the manifest is refused. A name that only contains
one (`agents`, `my-agent`) is fine.

## Wildcards: names not known in advance

Some extensions contribute names that something else chooses at run time: a workspace's own hook
files, for one. An entry of `tools`, `hooks` or `workKinds` that ends in `*` is a prefix wildcard
and matches every contributed name that starts with the text before it: `"project-hooks.*"`
declares `project-hooks.audit` and `project-hooks.lint`. The `*` is valid only once and only as
the last character (`a*b`, `*a` and `a**` are rejected). A bare `"*"` matches every name and is
accepted in `hooks` only; in `tools` and `workKinds` give a prefix. A wildcard cannot be narrower
than the host's other checks: a collision of two names is still an error.

An installer should show a wildcard as "contributes tools/hooks whose names are not known in
advance", not as a name, and a bare `"*"` as the widest form of it. Prefer a prefix over `"*"`
whenever the extension controls the names.

A wildcard makes the declared set open-ended, so the hook-name check no longer says anything
about what is contributed. The coding extension declares its hooks with a bare `"*"`: a workspace's
own hook files choose their names, and renaming them would change stored histories. For coding the
hook-name check is therefore a no-op, and the four names listed beside the `"*"`
(`agents-md`, `skills`, `scratch`, `working-root`) are documentation of what it contributes, not a
limit. Its tools are still held to the exact list. The services and settings checks are unaffected.

## `grants`

`grants: string[]` lists the verb-level capabilities the extension asks of the host's
per-extension services (`task:start`, `output:read`, `sub-agent:message`): `<noun>:<verb>`, each
part lowercase words joined by hyphens, one colon, no duplicates. It is data, so an installer can
show what an extension may do before running it.

A grant belongs to a service. The host supplies some services as factories (`hostServiceFor`) that
build one value per extension, and each declares the grants it understands; an extension's
manifest declares the grants of the services it provides ([`services.grants`](#servicesgrants)).
The host's **catalogue** is the union of both (a plain `hostService` value declares none). At
activation the host fails an extension, before its `activate` runs, with an `ExtensionGrantError`
naming the extension and the grant when:

- a grant is in no catalogue entry (a typo fails, and so does a grant of a service the app did not
  supply or no loaded extension provides), or
- a grant belongs to a service the extension cannot read, that is, not in its `services.requires`
  or `services.optional`.

Each service then enforces its own grants per method: the factory receives `{ name, manifest }`
and every method calls `requireGrant({ extension, grants, grant })`
(`@sheavly/extension/extension/grants.utils`), which throws an `ExtensionUndeclaredError`
(`use: 'grant'`, naming the grant, to be added to `grants`). A grant is a declaration the host
checks, not a sandbox: see [what the manifest is not](#what-the-manifest-is-not).

## `services.grants`

`services.grants` maps a service name this extension **provides** to the grants that service
understands, so the grants of an extension's own service are as visible as a host service's:

```json
"services": { "provides": ["sub-agents"], "grants": { "sub-agents": ["sub-agent:share"] } }
```

It is optional (absent means none). Each list follows the rule of `grants` (`<noun>:<verb>`, lowercase
kebab parts, one colon, bounded, no duplicates), a key must be in `provides` (the problem points
at `services.grants.<name>`), and a grant the host offers itself (the
[system-prompt grants](#the-system-prompt-grants)) cannot be claimed by a service. A grant may be
offered by two services. Like all of the manifest it is data: an installer reads it before any
code runs.

What the host does with it:

- Its catalogue lists every such grant for every loaded extension, before anything activates, so a
  consumer's `grants` entry verifies even when the provider is skipped (untrusted, a missing
  dependency); the consumer then reads the service as missing, like any service nobody provides.
- A consumer that lists the grant must list the service in `services.requires` or `optional`,
  with the same `ExtensionGrantError` as for a host service.
- The provider must provide a service that declares grants with `services.provideFor`, which hands
  `create` the consuming extension (its name, sealed manifest and live `contributedTools`);
  `services.provide` for it fails the provider's activation with an `ExtensionDefinitionError`
  ([services](services.md#services-an-extension-provides-per-consumer)).

What stays the provider's: **enforcement**. The host builds the scope per consumer, but it cannot
check that the provider's methods check the right grant, or any. The provider's methods call
`requireGrant` over `consumer.manifest.grants`, and review covers that they do.

## The system-prompt grants

Two grants belong to no service: the host offers them itself, so the catalogue always holds them
(`grantCatalogueOf` lists them under `HOST_PROVIDER`), a manifest that lists one never fails with
"no service offers it", and it need not list a service for it. Listing one while contributing
nothing is fine. Each covers only its own contribution; neither implies the other. Both strings
are defined once, in `@sheavly/extension/instructions/instructions.constants`
(`SYSTEM_PROMPT_EXTEND_GRANT`, `SYSTEM_PROMPT_REPLACE_GRANT`).

- **`system-prompt:extend`** lets the extension contribute `instructions: [{ name, text }]`, named
  in the manifest's `instructions` (never `baseInstructions`: that name is reserved for the
  replacement, so the app's omit label means one thing). Without the grant, an extension that returns any section fails
  its activation with an `ExtensionUndeclaredError` (`use: 'grant'`, naming the extension and the
  grant), like a service method called without its grant. An empty list needs no grant.
- **`system-prompt:replace`** lets the extension contribute `baseInstructions: string`, which
  replaces the generic base of the system prompt and nothing else: other extensions' sections and
  the app's own `instructions` still follow it. It has no manifest name list (it is one slot), but
  without the grant, activation fails the same way. At most one extension per run may hold it: a
  second one fails the run's merge with a `ContributionCollisionError` naming both, whichever
  activates first. When the app passes its own base explicitly, the app's base takes precedence
  over an extension's replacement; the app's explicit choice is not overridden. The app can also
  omit a section, or the replacement (by the reserved `BASE_INSTRUCTIONS_SECTION` name), with its
  `omitInstructionSections` option and always wins; the grant says what an extension may ask for,
  and the app still decides what reaches its prompt.

**These are the strongest grants an extension can ask for.** What an extension writes here IS the
system prompt: the model follows it as the harness's own instruction, ahead of anything the user
typed. The host checks only the shape of the text: a non-blank string of at most
`MAX_INSTRUCTION_CHARS` (4000) characters, read once and frozen
(`ExtensionInstructionError` otherwise, naming the extension, the section and the cap). It does
not and cannot check the **content**: that stays review-only. The host's own base prompt has a
recorded review that `npm run lint:prompt` checks; a text an extension contributes skips that
check, so an installer should read the section names and treat these grants as "may instruct the
model". A blank replacement is refused because it would silently drop the core guidance, which is
the app's choice and never an extension's.

## `emits`, and `serves`

`emits: { events: string[]; entries: string[]; modelFacingNotices: boolean }` declares what the
extension may send to a session through `context.emit`, and the entry types of its nodes'
channels. `events` lists exact event kinds, `<extension>.<kind>` with the manifest's name as the
prefix (kebab parts, no wildcard). `entries` lists exact entry types the same way, each in the
extension's namespace, once, at most 1000. `modelFacingNotices: true` allows
notices to the model; their topics are not listed, but each is `<extension>.<name>` too. The
code supplies the schema of each: `activate` returns `events: [{ kind, version, schema }]`,
`entries: [{ type, version, schema }]` and `notices: [{ topic, version, schema }]`, and the host
holds them to the manifest (see [what the host enforces](#what-the-host-enforces)). The node kinds
come from `workKinds`: `activate` returns `nodeKinds: [{ kind, version, schema, cursor? }]` for
kinds `workKinds` declares, and the extension starts a node of one through the background tasks
service it holds a grant for (see [node kinds](node-kinds.md)). It writes entries on that node's
channel with `context.emit.entry({ node, type, data, text })`, which needs no grant: the `type`
must be listed in `entries` and contributed. `opened` and `closed` are written by the host, are not
`<extension>.<name>` and so can be listed in no manifest.

`serves: { actions: string[] }` lists the actions the extension serves to a UI, by exact name: a
lowercase kebab name (`add-note`; the extension's name is already in the route, so it is not
repeated, and a name with a dot, slash, space or upper-case letter is refused), once each, at most 1000. **The host enforces it both ways**: `activate` returns `actions` (`defineAction`: the zod
schemas of the request and the response, and the handler), and a contributed action the manifest
does not list, or a listed one `activate` does not return, fails the activation (see
[Actions](contributions.md#actions)). Payload schemas stay in code and are checked at run time, on
each call; the manifest holds only the names, so an installer reads what an extension serves
without running it. (Earlier versions reserved the field with `<extension>.<kind>` names and did
not enforce it; nothing used it.)

## `ui`

`ui: { views, surfaces, streams, proposed }` declares what the extension may show, as data an
installer reads before any code runs. Every list defaults to empty and unknown keys are refused,
so an extension that declares nothing can show nothing.

```json
"ui": {
  "views": ["tests.run", "tests.summary"],
  "surfaces": ["transcript", "status", "panel", "notification"],
  "streams": ["tests.page"],
  "proposed": ["media"]
}
```

- `views`: the view kinds it may put, exact names `<extension>.<name>` in its own namespace
  (lowercase words joined by hyphens, as an event kind), once each, at most 1000. A kind names
  only a view: it cannot also be one of its `emits.events`, `emits.entries`, `attachmentTypes` or
  `workKinds`.
- `surfaces`: where it may put a view, from `transcript`, `status`, `panel` and `notification`
  (`prompt` is another issue's own request), once each. Declaring `views` with no `surfaces` is
  refused: no view could be put.
- `streams`: the frame streams (live media, spec §6.3) it may bind, `<extension>.<name>` in its
  own namespace. A `media` component binds one as `source: { kind: 'frames', stream }`; a `log`
  binds nodes only, so a `frames` source on a `log` is refused.
- `proposed`: the extended components (`media`, `chart`, `tree`, …: the catalogue's reserved
  names) it opts into. Only `media` has a schema on the wire so far; opting into one that has not
  is the declaration, and a view that holds it is refused as an unknown component. See
  [the media guide](media.md).

The names are checked like the other names a manifest holds (length, charset, no control
characters echoed in a message), and each problem is reported at its own path (`ui.views.1`).

**The host enforces it at each `context.ui` call** (not at activation: a view is shown from tools,
hooks and background work, like an emit): a `kind` that is not in `views` is refused as
`undeclared_view_kind`, a surface that is not in `surfaces` as `undeclared_surface`, a component
of an extended type that is not in `proposed` as `proposed_not_opted_in`, a `frames` source whose
stream is not in `streams` as `undeclared_stream`, and a button, form, choice or media input that
names an action not in `serves.actions` as `undeclared_action`. See [Views](ui.md).

## Reading it

`readManifest(source: string | URL): ExtensionManifest` (`@sheavly/extension/manifest/manifest.helper`)
reads the file synchronously, parses it as JSON and validates it with the schema. It throws an
`ExtensionManifestError` that names the file and lists every problem (invalid JSON, an unknown key,
a wrong type). It is the one place in the package that touches the file system.

It reads only a regular file of at most 256 KiB (a directory, pipe or device, or a larger file, is
an error), says so when a leading byte order mark is why the JSON does not parse, and cuts short
and strips control characters from whatever it echoes from the file's content (the `JSON.parse`
snippet, a key name). Names are at most 128 characters and a list at most 1000 entries.

- **An installer** reads a manifest before running any of the extension's code:
  `readManifest(path)` gives the `name`, `dependsOn`, services, settings and contributed names to
  show and to warn on.
- **An extension** reads its own, from its helper at `src/<folder>/<name>.helper.ts` (built to
  `dist/<folder>/<name>.helper.js`), two levels below the package root in both layouts:

```ts
const manifest = readManifest(new URL('../../sheavly.json', import.meta.url));

export const notes = defineExtension({ manifest, activate });
```

`defineExtension` takes the manifest and derives the extension's `name`, `dependsOn` and
`settings` from it; they are never repeated in code. It validates the manifest again, so one built
in memory is held to the same rules as a file. It holds a deep-frozen copy, so changing the object
passed in afterwards changes nothing, and a manifest that is not an object throws an
`ExtensionDefinitionError`.

## Settings

Each entry of `settings` declares one setting the user can change. Besides `name`, `type`,
`default` and `description` it has three optional fields that say who may change it and whose
value counts:

- `scope`: `"user"` (the default) or `"project"`. A `user` setting is set only from the user's own
  files (the global and the profile layer). A `project` setting may also be set from a
  workspace's `.sheavly/settings.json`, the weakest layer.
- `restricted`: a boolean, `false` by default. A `restricted` setting is taken from a workspace only
  while the workspace is trusted. `restricted: true` with `scope: "user"` is rejected, because a
  `user` setting is never read from a workspace, so the flag would promise a protection that does
  nothing; a restricted setting must say `"scope": "project"`.
- `precedence`: a key of the layer-order table `LAYER_ORDERS`
  (`src/manifest/manifest.constants.ts`), `"user"` by default. It is the order the layers are read
  in, strongest first, and the first that sets the setting decides it, whole: `"user"` reads the
  global layer, then the profile's, then the workspace's, so a repository's file never overrides
  the user's own; `"workspace"` reads the workspace, then the profile, then the global layer, so the
  most specific layer wins and the others only fill in where it says nothing. An order that reads
  the workspace before one of the user's own layers is only allowed for a setting that is `project`
  and `restricted` (the manifest is rejected otherwise), so an untrusted repository can never
  override the user: its value is left out, reported as `restricted`, and the next layer decides.
  The check is derived from the table, so a new order needs no change to it.

```json
{
  "name": "notes",
  "settings": [
    {
      "name": "notes.max-notes",
      "type": "number",
      "default": 50,
      "description": "How many to keep",
      "scope": "project"
    },
    {
      "name": "notes.export-dir",
      "type": "string",
      "default": "notes",
      "description": "Where notes are exported, inside the project",
      "scope": "project",
      "restricted": true
    },
    {
      "name": "notes.skip-folders",
      "type": "string-list",
      "default": [],
      "description": "Folders notes never read; a project's own list replaces the user's",
      "scope": "project",
      "restricted": true,
      "precedence": "workspace"
    }
  ]
}
```

A `project` setting that is not `restricted` applies from a workspace that is not trusted, so declare
it only if a hostile repository setting it is harmless. A `project` string setting is input the
repository controls: an extension that uses it as a path or a URL must confine it itself, or
declare it `restricted`. How the layers combine, and what happens to a workspace value that is not
allowed, is in [lifecycle](lifecycle.md#where-setting-values-come-from).

### Setting types

A setting's `type` is a key of one table, `settingTypes` in
`src/manifest/setting-types.validator.ts`, and its `default` must be a value of that type:

| Type          | A value is                                                           | A TypeScript value is |
| ------------- | -------------------------------------------------------------------- | --------------------- |
| `string`      | a string, at most 1000 characters in a settings file                 | `string`              |
| `number`      | a number                                                             | `number`              |
| `boolean`     | `true` or `false`                                                    | `boolean`             |
| `string-list` | a list of strings (at most 1000, each at most 1000 characters), `[]` | `readonly string[]`   |

A list is one value: the layer that sets it sets all of it, and an empty list is a value (it
overrides what the layers below set), not an absence. A list read by an extension is frozen.

**Adding a type** is one entry in that table: what a settings file may hold (`value`) and what a
manifest may declare as its default (`default`). The manifest schema, the settings-file schema,
the check of a value against its declaration, the message that names a type, the JSON Schema
(`npm run schema -w @sheavly/extension`) and the TypeScript types (`SettingTypes`, `SettingValue`,
`SettingManifest`) are all derived from it. The compiler then points at the one test that must
learn the type (`manifest-setting-types.validator.test.ts` holds a sample default for every
type) and at the fake that builds a declaration from a value (`fakeSetting`).

### No credential settings

There is no secret setting type, and a setting's name may not look like a credential: the
`<setting>` part after `<extension>.` is split into segments at `-`, `_` and `.`, and the manifest
is rejected when a segment is, ignoring case, one of `key`, `token`, `secret`, `password`,
`credential`, `passwd`, `apikey`, `pwd`, `bearer`, `passphrase`, `auth`, `accesstoken`,
`secretkey` or `privatekey` (so `api-key`, `access-token`, `db-password` and `http-auth` are
rejected). The match is on a whole segment, not a substring: `monkey`, `author`, `keyboard-layout`,
`tokenizer` and `max-tokens` are accepted. The trade-off is in both directions: a harmless name
with one of those words (`sort-key`, `max-key-length`) is a false positive and must be renamed,
and a credential under a word not in the list (`pat`, a name in another language), a plural
(`tokens`) or a run-together compound the list does not name is not caught. The rule keeps the
obvious mistake out of a manifest; it does not make a setting a safe place for a credential. The
settings files are plain JSON and a repository's file is shared, so a credential does not belong
in a setting or a settings file.

## Settings keys

A typed key refers to a manifest entry: `settingKey({ manifest, name: 'notes.max-notes', type: 'number' })`
is a `SettingKey<number>` whose default, description, `scope` and `restricted` are the manifest's.
It throws an `ExtensionDefinitionError` when the manifest does not declare the name or declares
another type.

## What the host enforces

The host holds an extension to its manifest and fails loudly, naming the extension, what it did and
the name (`ExtensionUndeclaredError`).

- **Before activating**: each name in `services.requires` must be readable by the extension, supplied
  by the host or provided by one of its dependencies. If not, the extension is not activated and is
  `skipped` with the reason `service` and the `missing` names. What depends on it is skipped for
  `dependency`; the other extensions are unaffected.
- **Before activating, for `grants`**: each must be in the catalogue (the supplied services and
  every loaded extension's `services.grants`) and belong to a service the extension reads, else it fails (`ExtensionGrantError`, in `result.failed`,
  dependents skipped) without running `activate`. The two
  [system-prompt grants](#the-system-prompt-grants) are the host's own and need no service. See
  [`grants`](#grants).
- **During `activate`**: `services.get` for a name not in `requires` or `optional`, `services.find`
  for one not in `optional` or `requires`, and `services.provide` or `provideFor` for one not in
  `provides` throw at the call (`provide` also throws for a service that declares grants). Services the host supplies are held to the same list: an extension that reads
  `session-info` must declare it, which is what lets an installer see it (and its grants).
- **After `activate` returns**: a contributed tool, hook or work kind not listed in `tools`,
  `hooks` or `workKinds` (exactly, or by a wildcard entry) fails the activation. The extension is deactivated (it had activated), its
  services are dropped and its dependents are skipped. The host reads each name once, keeps what
  it checked and merges only that; if the lists or a name changed before the merge (the extension
  keeps its references while others activate), the extension fails the same way, with an
  `ExtensionContributionChangedError`, and its dependents are rolled back too. The same holds for
  `events` (each `kind` must be listed exactly in `emits.events`) and `notices` (needs
  `emits.modelFacingNotices: true`, and each `topic` must start with `<extension>.`), whose lists
  the re-verification covers, and whose names collide like any other contribution. So do
  `nodeKinds` (each `kind` must be declared in `workKinds`, exactly or by a wildcard) and
  `entries` (each `type` listed exactly in `emits.entries`): the host also refuses a name outside
  `<extension>.<name>`, a `version` that is not a positive safe integer, a `schema` that is not a
  zod schema and a `cursor` that is not `sequence` or `byte`, and records the names, versions,
  schemas and cursors. The re-verification of an event, notice, node kind or entry type also
  compares each item's `version`, `schema` (by identity) and `cursor` with what was recorded.
- **After `activate` returns, for attachment types**: each contributed type's `name` must be listed
  exactly in `attachmentTypes`. The host reads the name and the media types once and hands on its
  own frozen copy (`Object.freeze`d, with `inspect` and `toText` calling the extension's own);
  the re-verification fails an extension whose list, a type's name or a type's media types changed
  after the check. Two types that take one media type (a type listing one twice included) collide
  like any other contribution, naming both extensions, so a file is never read by whichever type
  came first.
- **After `activate` returns, for actions**: each contributed action's `name` must be listed
  exactly in `serves.actions` (`ExtensionUndeclaredError`, `use: 'action'`), and, unlike a tool,
  each listed action must be contributed (`ExtensionUnservedError`): the manifest is exact for what
  an extension serves to a UI. The name must be a kebab name, `request` and `response` zod schemas
  and `handler` a function. The host reads the name once, holds the schemas by reference and
  merges its own frozen copy whose handler calls the extension's; a list, a name or a schema
  changed after the check fails the extension (`ExtensionContributionChangedError`), and two
  actions of one name in an extension collide. The host does not check what a handler does: it
  is the extension's code, reaching only what the extension read through its declared services.
  See [Actions](contributions.md#actions).
- **After `activate` returns, for the system prompt**: each contributed instruction `name` must be
  listed in `instructions`, the manifest must list `system-prompt:extend` (any section) and
  `system-prompt:replace` (a `baseInstructions`), and every text must be a non-blank string of at
  most `MAX_INSTRUCTION_CHARS` characters, else the extension fails like any other undeclared
  contribution and none of its sections or base is merged. Each section is kept as the host's own
  frozen `{ name, text }` copy and `baseInstructions` as the string read once, so what the
  extension does with its objects afterwards changes nothing. Two sections with one name, or a
  second `baseInstructions`, collide (`ContributionCollisionError` naming both). Merged sections
  come out in activation order. A manifest that lists a prompt grant, or a name, it never uses is
  fine.
- **At each emit** (`context.emit.event` / `.notice`): before `activate` has returned and passed the
  check above it throws "not activated yet". It then accepts only a kind or topic the extension
  contributed (an undeclared one is an `ExtensionUndeclaredError`, a declared one it never
  contributed an `ExtensionEmitError`), takes the `version` from the contribution, never from the
  caller, parses `data` against the contributed schema (an `ExtensionEmitError` naming the
  extension, the kind and the issue paths, never the values; a schema or data that throws, such as
  a cycle or a throwing getter, is the same error), and then parses the finished envelope with the
  protocol's own event or notice schema, which holds the name and namespace, the version, `text`
  (1 to 2000 characters) and the serialized `data` (16384 bytes) to the stream's and history's
  caps (`invalid-envelope`). The kind or topic in a message is quoted and truncated. Without an
  emit sink from the app, an emit throws.
- **Contributions are armed from what was recorded.** Each event kind and notice topic must be
  `<extension>.<name>` in the extension's namespace, each `version` a positive safe integer and each
  `schema` a zod schema (an object with a `safeParse` function), or the activation fails
  (`invalid-contribution`), naming the extension. The emitter is armed from the
  names and versions read once at that check, never from the live objects (a schema is held by
  reference).
- **`emit` ends with the extension.** The host disarms it wherever it stops, drops or fails the
  extension: `deactivate()`, a roll-back for a changed contribution (and its dependents), a late
  stop, a collision or abort, a failed `activate` or contribution check. Afterwards every emit
  throws `deactivated`, so a tool or task that kept `context.emit` cannot publish. It is disarmed
  before the extension's own `deactivate()` runs.

The host works from one deep-frozen copy of each extension's manifest, taken when it receives the
extensions: `requires`, the service views, the contribution check and the settings all read that
copy, and the extension's `name`, `dependsOn` and settings are derived from it. A setting is read
through the manifest's declaration (its default and type), never through what the key says.

Both failures land in `failed` as an `ExtensionActivationError` whose `cause` is the
`ExtensionUndeclaredError` or the `ExtensionContributionChangedError`. There is no way to switch
the host's own checks off: a test that contributes something declares it (`fakeExtension` builds
the manifest from what the test says). That is about the host's checks only; see below for what
they do not cover.

## What the manifest is not

- **Not a sandbox.** An extension is Node code: it can use `fs`, `child_process`, `fetch` and
  `process.env` without declaring them. The manifest declares only the capabilities the host
  mediates (the run and extension services, the contributions the host merges, settings), and the
  host's checks cover those.
- **`emits` is a host-checked gate, not a sandbox.** The host checks what passes through
  `context.emit`; an extension is Node code, so nothing stops it from reaching a session's stream
  by another route: no scoped service hands out `publish`, `queueNotice` or `subscribeRun`, but code that imports
  the runtime and obtains a registry could call them, skipping the declaration and naming any
  extension in the envelope, which is impersonation to the model (the registry refuses a malformed
  notice and caps the outbox, but does not check who it names). The sink is an option of the host,
  not a service, so an extension that only holds the emit capability cannot emit under another's
  name. Lint rejects the runtime import in an extension's source; review covers the rest. The
  `session` an emit names can be any session of the run, sub-agents included; it
  cannot cross conversations, because one registry serves one conversation.
- **The content of a system-prompt text is review-only.** The host enforces the grant, the
  declared name, the cap and that the text is a non-blank string; nothing checks what it says.
  Lint covers only where the text lives: `harness/prompt-location` requires a section's `text`
  and `baseInstructions` to come from a `*.prompt.ts`, with the gaps listed in
  [contributions](contributions.md) (`Object.assign({ name }, { text })`, a section array in a
  class field, `c.baseInstructions = '...'` on a `Contributions` variable, a `get text()`), which
  stay review-only. The recorded prompt review (`npm run lint:prompt`) covers the
  host's own base prompt, not text an extension contributes. The 4000-character cap applies to a
  replacement base too, so it cannot carry the host's own generic base (about 34 KB): it is meant
  for a short base, and an app that needs a long custom base sets `baseInstructions` itself.
  Section texts are frozen copies;
  tools, work kinds and hooks are not (next item).
- **Item objects are not frozen.** Tools, work kinds and hooks are kept as the extension returned
  them. The host records and merges the names it checked and re-verifies them (and the lists)
  right before the merge, but a getter that changes what an object does or says after the merge is
  the extension's own responsibility: an extension is Node code.
- **`readManifest` stats a file, then reads it.** A path swapped for a FIFO between the two can
  block the read. That needs write access to the extension's own directory.
- **Wildcards make a declared set open-ended**, including coding's bare `*` for hooks (see
  above). An installer should not read a wildcard as a list.
- **The `sub-agents` service grants a right the lists do not show.** The agents extension provides
  it, and whoever reads it can share tools and hooks with sub-agents without those names
  appearing in its own `tools` or `hooks` (`share` is a service call, not a contribution).
  `share` needs the grant `sub-agent:share` in the manifest's `grants` (the agents extension
  declares it for `sub-agents` in its `services.grants`), and the service in `requires` or
  `optional`: an installer reads that grant as the right to put tools and hooks in every
  sub-agent. Without it `share` throws an `ExtensionUndeclaredError` (`use: 'grant'`). The service
  is write-only: `share` copies the lists and validates each entry (an object with a non-empty
  string `name`, no duplicate), but does not freeze the tool and hook objects, which are held by
  reference. The shared lists cannot be read or changed through the service. What an extension
  shared is taken back when its scope is disarmed (it failed after sharing, was rolled back or
  stopped, or `agents` stopped): sub-agents started afterwards do not get it, sub-agents already
  running keep what they were given. What the host does not check is the shared names against
  the sharer's own `tools` and `hooks`: they are a service call, not a contribution.
- **Grants are global strings, not per service.** A grant name is one entry in the host's
  catalogue; the catalogue does not record which service it belongs to. Two providers may declare
  the same grant name, and a consumer that lists it and requires either service verifies. That is
  no bypass: reading each service still needs its own `requires`, and each provider enforces its
  own methods. Name a grant after the provider's capability (`<noun>:<verb>` with a noun that
  names it: `sub-agent:share`, not `share:use`), so one grant does not read as the right to
  something else.
- **The consumer a factory receives is a frozen snapshot.** `create(consumer)` of a host or an
  extension service gets one `Object.freeze`d `{ name, manifest, contributedTools }` per
  extension, the same object the extension holds when it reads its own service. It cannot be
  renamed or have `contributedTools` replaced, so a scope never reads the identity or the vouched
  tool names of another extension; `contributedTools()` still answers live.
- **A throwing `disarm` is contained and reported.** A service instance's `disarm` should not
  throw; if it does, the host keeps going (every other scope is still disarmed, every
  extension's `deactivate()` still runs) and the error comes back in the list `deactivate()`
  returns, or in `lateDeactivationErrors` when it happens while activating, or, when the
  activation fails, from the next `deactivate()`. A `disarm` that returns a promise is not
  awaited: its rejection is collected best-effort when it settles (possibly after the stop
  returned). A `disarm` that hangs synchronously blocks `deactivate()` for every extension.
- **The `services` an extension receives is a plain object.** Each extension gets its own view
  (`get`, `find`, `provide`, `provideFor`), not frozen: an extension can replace its own `get`,
  but it cannot reach another extension's view, and what the host checks (the declared use, the
  readable providers) does not run through that object.
- **The JSON Schema is the shape only.** `readManifest` is authoritative: cross-field rules
  (a setting under the extension's own name, `restricted` on a `user` setting, a credential-looking
  setting name, a name both required and optional, a dependency on itself) are not expressible in it.
- **A service key matches by name, not identity.** Two `defineService('x')` keys are the same
  service to the host.
- **`readManifest(string)` is not confined to a root.** An installer must not pass it an untrusted
  path.
- **A required service of an extension this one does not depend on is skipped as missing.** What
  is readable depends on `dependsOn`, so it also depends on activation order: an extension must
  `dependsOn` the provider of what it requires.

## The JSON Schema

`sheavly.schema.json` is generated from the zod schema (`z.toJSONSchema`) and committed at the
package root. After changing `manifest/manifest.validator.ts`, run `npm run schema -w @sheavly/extension`;
a test fails while the file is out of date.
