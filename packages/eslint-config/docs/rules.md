# Rules

The file kinds and every `harness/*` rule the shared config (`baseConfig`) applies to every workspace.

## File kinds and conventions

Everything below lives in `packages/eslint-config/src/`: kinds and their policies in `file-kinds.js`,
the rules in `rules/` (registered in `plugin.js`, tested in `__tests__/`), and the config every
workspace uses in `base.js`. Each workspace's `eslint.config.js` is
`baseConfig({ tsconfigRootDir: import.meta.dirname })` plus its own boundaries; `npm run lint` at the
root lints every workspace with its own config. Each convention is its own rule ID, so an override
switches off exactly one, on the files it is for, with a reason.

| Kind        | Holds                                                    | May export                                     | Max lines |
| ----------- | -------------------------------------------------------- | ---------------------------------------------- | --------- |
| `types`     | shared shapes                                            | only types (imports `type`s)                   | 300       |
| `constants` | literal values, `as const`                               | only literals                                  | 300       |
| `prompt`    | authored model text, tables and pure typed renderers     | text/data, functions; no types/classes/schemas | 300       |
| `utils`     | pure helpers: no I/O, no services                        | code                                           | none      |
| `validator` | zod schemas for external input, `parse*` functions; pure | code, schemas                                  | 300       |
| `helper`    | stateless functions; may do I/O, call services           | code, no classes                               | none      |
| `service`   | code that owns state                                     | code, at least one class                       | 300       |
| `tool`      | one agent tool (`defineTool`)                            | code                                           | 150       |
| `adapter`   | one model backend (`defineAdapter`)                      | code                                           | 150       |
| `routes`    | one group of HTTP routes (a function building a `Hono`)  | code, no classes                               | 150       |
| `errors`    | error classes                                            | code                                           | 150       |
| `component` | one React view (`.tsx`), a function component            | code, no classes                               | 150       |
| `fake`      | test-only fakes in a `testing/` folder                   | code                                           | 300       |
| `test`      | Vitest files in `__tests__/` (`.test.tsx` for a view)    | code                                           | 500       |

Max lines counts lines of code (blank and comment lines aside), enforced by `max-lines`. `utils` and
`helper` files have no cap: they are stateless functions that grow with their subject, so a long one
is split by responsibility only when it does several jobs, not to fit a number. A file with no kind
(an entry point, the demo) is capped at 300. The limits live in `file-kinds.js`.

- `harness/file-kind`: every module file is named `<name>.<kind>.ts` (kebab-case, known kind);
  tests only in `__tests__/`, and only tests there. Only a `component` (a React view) is
  `<name>.component.tsx`, and a test of one may be `.test.tsx`: a kind's extensions are in
  `file-kinds.js`, and a package never exports a `.tsx` kind (views belong to an app).
- **React** (`react-hooks/rules-of-hooks`, `react-hooks/exhaustive-deps`, every workspace's
  source): a hook is called only from a component or another hook, with its dependencies listed.
  Plain `.ts` tests and fakes are excluded because their lifecycle helpers also use `use*` names;
  `.tsx` tests remain checked.
- `harness/kind-contents`: code files export no types and no literal constants; those go in the
  module's `*.types.ts` / `*.constants.ts`. A code file also keeps no top-level literal `const`,
  exported or not (the kind's `constantsElsewhere` policy; fakes and tests are exempt): a number,
  string, regex or literal table moves to `*.constants.ts`. A `*.service.ts` exports a class, a
  `*.helper.ts` none, and only a `*.validator.ts` exports zod schemas. Unexported local types and
  schemas are fine.
- `harness/pure-imports`: `*.utils.ts`, `*.validator.ts` and `*.prompt.ts` import no I/O modules and no services, helpers, tools or adapters. Prompt files additionally reject mechanically recognizable direct I/O, model calls and state/side effects; pure rendering, local helpers and pure dependencies are allowed.
- `harness/layout` and `harness/imports`: every workspace holds together as the layout reads it
  from the workspaces (a domain, one of `generic`, `coding` or `tooling`; `tooling` is a workspace
  source never imports, such as this one, so a dependency on it must be a dev dependency; named
  after its folder, no app or coding-from-generic edge, and
  a transport such as `@sheavly/client`, `sheavly.transport`, only from an app; the one
  exception to "no app edge" is the launcher, `sheavly.launcher: true`, set with
  `npm pkg set sheavly.launcher=true -w apps/sheavly`: exactly one workspace, `apps/sheavly`
  named `sheavly`, may depend on the apps `LAUNCHER_ENTRIES` (`src/layout.js`) lists, and it
  keeps every other edge rule and is itself imported by nothing; the flag on any other
  workspace, a second launcher, or the name `sheavly` without the flag fails; such an app may
  `exports` only its entry files that list names, one by one (`./run-server/run-server.helper`),
  no app sets `main`, `module` or `browser`, and `harness/imports` then fails an import of any
  other subpath of it or of its bare name), and
  imports follow the graph: another workspace only if `package.json` depends on it (dev
  dependencies for tests), test-only workspaces only from tests and fakes, no relative import
  across workspace roots. A dynamic `import()` is checked when its specifier is a string or a
  template literal with no `${}`; a computed one is not. Modules marked by `sheavly.appOnlyModules` accept value imports only
  from apps, tests, fakes and their own module internals; package tools cannot select them either.
  Type-only imports are allowed. The check includes package subpaths (including self-imports),
  relative imports, re-exports and literal dynamic imports; layout validates the metadata against
  actual direct `src/` module folders.
- `harness/extension-definition` (source files of `extensions/*` workspaces, not tests): every
  `defineExtension({ … })` is built from its workspace's `sheavly.json`: the argument is an object
  literal (no spread) that passes `manifest` and does not pass `name`, `dependsOn` or `settings`,
  which come from the manifest and would drift if repeated. `manifest` is
  `readManifest(new URL('<path>', import.meta.url))`, where `readManifest` is the import from
  `@sheavly/extension/manifest/manifest.helper` (under any local name; a local function of that
  name, or an import from elsewhere, is reported), with a string-literal path, written in the
  call or in the module-level `const` it names, and the path, resolved from the file's own
  location, is exactly the workspace's `sheavly.json` (`'../../sheavly.json'` from
  `src/<folder>/`). A wrong depth, another extension's file, an object literal (allowed in tests
  and for third parties, never in an extension's own source), a non-literal path, a parameter,
  `let` or import standing for the manifest, and a missing `manifest` are each reported with the
  path to write.
  It reads the layout from disk (`readLayout`), so a new extension is covered with no edit, and
  takes the `root`/`layout` options of the other layout rules. Review covers an extension built by
  a helper rather than a direct `defineExtension` object literal, a manifest read through another
  function that returns it, and what the manifest declares against what the code does (the
  host's activation check throws for that). The file itself is the layout check's, below.
- **An extension's `sheavly.json`** (`harness/layout` and the layout check, one implementation in
  `extension-manifest.utils.js`, read with `JSON.parse` only): every `extensions/*` workspace has
  one; it can be read (a directory named `sheavly.json`, or no permission, is reported, not
  thrown), is valid JSON and an object; its `name` is the folder name; its `dependsOn` equals, as a
  set, the other extension workspaces in the package's `dependencies` (dev dependencies don't
  count); and the package's `files` lists `sheavly.json`, so it ships. A workspace outside
  `extensions/` has none. The rest of the schema (types, settings, wildcards) is validated by
  `readManifest` when the extension loads, not here: this package depends on neither
  `@sheavly/extension` nor zod. Each message says what to change.
- `harness/extension-no-runtime-registries` (source files of `extensions/*` workspaces, not tests
  or fakes): an extension reads run state through the scoped services the host builds for it
  (`services.get(KEY)` in `activate`, limited by its manifest's grants), so it must not take the
  full registries. A VALUE import of the runtime session, task or approval service modules, or of
  `@sheavly/host/host/host.helper` (`createHarness`), fails, in any form: `import`, a re-export,
  `export * from`, a dynamic `import('…')`, `require('…')` and `import x = require('…')` with a
  literal or expression-free template path. A relative path into a workspace's `src/` and a package
  specifier with `.`/`..` segments are resolved to the module they reach before matching. The rule
  has no exceptions: no option, list or file is exempt, and inline directives are off. Gaps:
  files under `testing/` and `__tests__` are exempt by file kind, and value imports of the loop's
  runner and of host `*Scope` classes are not flagged. Type-only uses are allowed (`import type`,
  `import { type X }`, `export type`), and so are the work factories
  (`@sheavly/runtime/tasks/work.utils`, `work.types`). The registry modules are not listed in the
  rule: they are read at lint time from the imports of the `Harness` type in
  `packages/host/src/host/host.types.ts` (each member typed by a name imported from a `*.service`
  module), so a new registry is covered with no edit; when that file cannot be read, or yields no
  registry, every extension file gets one error saying so, instead of going silent. The node
  registry (`@sheavly/runtime/nodes/node-registry.service`, the `nodes` member of `Harness`) is
  denied this way and pinned: tests assert that the set read from this repo's `Harness` type holds
  it (so a host that stopped typing it would fail them), that a value import of it fails in every
  form listed above, and that the scope types an extension is allowed (`BackgroundTaskScope` from
  `@sheavly/extension/run-services/run-services.types`) pass. The registry's entry quota
  (`@sheavly/runtime/nodes/entry-quota.service`), which `Harness` does not name, is denied with it
  (`REGISTRY_PARTS` in the rule, listed only while `NodeRegistry` is denied) and tested the same
  way. The host's idle-forgetting policy is denied the same way (`IDLE_POLICY_MODULES` in the rule):
  `@sheavly/host/run-services/` `close-forgettable.helper`, `never-forget.helper`,
  `subtree-of.helper`, `idle-agents.service`, `idle-limits.service`, `idle-sweeper.service`,
  `idle-agents.types` and `idle-agents.constants` (the
  last is not in the host's exports map, so only a relative path reaches it, resolved first). It
  closes sub-agents with no authority beyond an owner id, so only the host may use it; the message
  says to use the scoped run services. A type-only import stays allowed, as for the registries.
  Files of `packages/host` and `apps/*` are not checked. An option typed with `NodeRegistry` in an `*ExtensionOptions` is
  `harness/extension-options-use-services`'s. A type-only import of either stays allowed: it brings
  no value, and nothing hands an extension an instance. Tests assert
  that the extension sources of this repo have no violation (the rule run over `extensions/*`
  with no options) and that a file shaped like a harness builder (a value import of `createHarness`
  from `@sheavly/host/host/host.helper` in an extension file) fails. Limits: this is not a sandbox. An
  extension is Node code and can still reach a registry at runtime through a computed or
  non-literal `import()`/`require` path, `createRequire`, `globalThis`, a prototype, or an object
  another module hands it; a registry module imported under a different specifier (a relative
  path into the package) is not matched; and what the manifest declares against what the code
  does is the host's activation check and review.
- `harness/extension-public-contract` (source files of `extensions/*` workspaces, not tests or
  fakes): `@sheavly/extension` is the contract between the app and the built-in extensions. An
  extension may use as many other libraries as its own substance needs (core, protocol, workspace,
  process, tools, the runtime's helpers, other extensions), but it does not reach the app through
  the app's own package and it takes the contract from `@sheavly/extension`. Three things fail.
  (1) Any import of `@sheavly/host` or a subpath of it: a static `import`, `import type`,
  `export … from`, `export * from`, a dynamic `import('…')`, a type query
  (`typeof import('…')`, `import('…').X`) and `import x = require('…')`, each with a literal (or
  expression-free template) specifier. (2) An import, from another `@sheavly/…` package than
  `@sheavly/extension`, of a name that package exposes as the contract, matched by the IMPORTED
  name (`import { SESSION_INFO as S }` counts): the message gives the path to use instead. A
  third-party library is not checked, since a name such as `MODEL` is generic. (3) An import of
  test code in production source: a relative or `@sheavly/…` specifier with a `testing` folder
  segment or a `.fake` file name (a `../testing/` path, an `@sheavly/workspace/testing/…`
  subpath), in any form of (1), `import type` included. A fake is exempt
  from these rules and may import the host, so production must not reach one: move what it needs
  into production code. Files that are themselves tests or fakes are exempt. The names are not listed in the rule: they are read at
  lint time (`extension-contract.utils.js`, cached by modification time) from what
  `packages/extension/src/run-services/run-services.utils.ts` (the keys),
  `packages/extension/src/run-services/run-services.types.ts` (types defined or re-exported) and
  `packages/extension/src/errors/scopes.errors.ts` export, so a new key, type or error is covered with no edit. A missing,
  non-regular or unparsable file adds no names and never crashes: check (2) then covers less, check
  (1) needs no file. Allowed: anything from `@sheavly/extension/…`, and imports of other names from
  core, protocol, runtime, workspace, process, tools or another extension; a name a file declares
  itself is no import. The registries and builders of the runtime stay
  `harness/extension-no-runtime-registries`'s. Tests assert both paths with RuleTester, a
  throwaway package that gains a name, a tree with no package files, and that the real
  `extensions/*` source has no report and the real contract list holds `SESSION_INFO`,
  `SessionInfoView` and `ScopeDeactivatedError`. Limits: a non-literal dynamic `import(name)`,
  `require(…)` and a `createRequire(…)(literal)` call are not seen; a relative specifier into
  another workspace's source is not resolved to a package (only the `testing`/`.fake` check reads
  it); an import hidden behind a type-only alias file (a local file re-exporting the name) is not
  followed; matching is by name, not structure (a differently named identical type is a miss);
  `export * from` is not followed in the package's own contract files (the host check does catch
  it); a specifier written with unusual casing (`@Sheavly/Host`) is not matched. The rule is
  enabled for `src/**/*.{ts,tsx}` of an extension workspace only: `.js`, `.cjs`, `.mts`, `.cts`
  files and files outside `src/` are not linted (`SOURCE_FILES` is shared by every rule, so it is
  not widened for this one). The `testing` folder segment and the `.fake` file name are matched
  case-sensitively, a `.fake.d.ts` file is not caught, and a `#` subpath import is not seen. The
  dependency kind of `@sheavly/host` in an extension's `package.json` is not checked here but by
  the layout check (`npm run layout`, `scripts/check-layout.mjs`, next to the provider check): an
  extension may list the host only in `devDependencies`.
- `harness/extension-declares-grants` (source files of `extensions/*` workspaces, not tests or
  fakes): a scoped run service refuses a call whose grant the extension's `sheavly.json` does not
  list, but only when the call runs, so a call in a tool's `execute`, a hook handler or a rare
  branch can stay unseen. The rule reports a call to a method of a scoped service when the
  workspace's manifest `grants` lacks the grant that method needs; the message names the grant,
  the `service.method` (`approvals.request({ tool })` for an argument grant) and the manifest to
  edit (the workspace's own `sheavly.json`, as a path from the repo root). It is syntax only: no type information, so it adds
  nothing to the typed-lint cost. A call is recognised in three forms. (a) A KEY imported from
  `@sheavly/extension/run-services/run-services.utils` (under any local name) that is a key of
  that file. (b) A scope value: `services.get(KEY)` or `services.find(KEY)` on any receiver,
  chained directly (`services.get(KEY).list()`, `services.find(KEY)?.list()`) or bound with
  `const` or `let` (`s.list()`, `s?.list()`, `s!.list()`), also from a nested function or callback
  that uses the variable, which is the lazily run case. The value is followed through `as`,
  `satisfies` and `<T>` type assertions as it is through `?.` and `!`
  (`(services.get(KEY) as SessionInfoView).list()`, `const s = services.get(KEY) as T; s.list()`).
  A variable is followed when EVERY value written to it is a read of the same service, in any
  order: its initialiser if any and each `=` assignment (`let s; s = services.get(KEY)`,
  `let s: T | undefined; s = services.find(KEY); s?.list()`, a call before a later write), looking
  through the same casts. A write of `undefined` or `null` is neutral. A variable that is also
  assigned something else (another variable, a call that is not a scope read), assigned two
  different services, or changed by a destructuring, `++` or `+=` is mixed and NOT followed:
  review-only. (c) A parameter or variable annotated with
  a scope type imported from `@sheavly/extension/run-services/run-services.types` (under any local
  name; `T | undefined` counts), mapped to its service through the key that carries the type
  (`SessionInfoView` to `session-info`); a type carried by two keys is checked against both
  services. The annotation vouches for the initial value (an initialiser or a parameter default),
  but a later assignment must be a read of that service, else the variable is not followed. Which grant each method needs is read at lint time from `RUN_SERVICE_GRANTS` in
  `packages/extension/src/run-services/run-service-grants.constants.ts` and the keys from
  `run-services.utils.ts` (`run-service-grants.utils.js`, `run-service-types.utils.js`; parsed, not
  executed, cached by modification time and size), so a new scope method or a new service is
  covered with no edit. The mapping is checked first, before the manifest: when the file exists
  and parses but is not the documented plain literal (it yields no entries, or has an entry the
  reader cannot read: a spread, a call, a computed key, a new shape; one unreadable entry empties
  the whole table), the rule REPORTS once per linted extension file, naming the file and saying
  `RUN_SERVICE_GRANTS` must be a plain literal of the documented shape, even for an extension
  with no manifest (the rule has gone blind). A missing file (a throwaway tree, a checkout
  without the extension package) or a syntax error (the compiler reports it) stays silent, as
  does a missing or unreadable keys file. A method the mapping does not list is ignored (the host's tests catch a scope that gains
  one). A `{ grant, arguments }` entry also needs the argument's grant when the call's first
  argument is an object literal with a non-computed property of that name (a quoted or shorthand
  name counts; a literal `undefined` value does not); a spread, a computed key or a non-literal
  argument leaves only the base grant checked. The manifest is read with the layout's
  `sheavly.json` reader: one that is missing, not JSON or has `grants` that is not an array makes
  the rule report no call, since the layout check and the other rules report that (a broken
  mapping is still reported, as above); a manifest without
  `grants` declares none. A manifest listing grants in any order is the same. The converse, a
  declared grant that no call needs, is deliberately NOT reported: a per-file rule cannot see the
  whole workspace, and a grant can be needed by a call it cannot follow; a test pins that a
  manifest with grants no call uses reports nothing. Review-only, not reported and not claimed as
  covered: a scope passed around (as a function argument without an annotation), destructured
  methods (`const { list } = scope`), a method read without a call (`const f = scope.list`, and the
  `approvals.canAsk` flag), a computed key (`scope[name]()`), a scope stored on an object or a
  class field, a copy of the scope (`const t = s`), a `services` object that is not named in a call
  the rule sees, a service an extension PROVIDES (`sub-agents` with `sub-agent:share`: its keys are
  not in the mapping, so the rule ignores them; see #380), an `any`-typed value, a variable
  that is also assigned something else or another service, a namespace key import (`import * as keys …; services.get(keys.SESSION_INFO)`), a
  parameter annotated through a destructured pattern
  (`function f({ s }: { s: SessionInfoView })`), a call through `.call`, `.apply` or `.bind` or
  `Reflect.apply`, a key aliased to a local constant (`const k = KEY; services.get(k)`), a key
  imported from a local re-export file, a scope used inside a `Promise.then`-style callback whose
  parameter is not annotated, and the argument grants of a non-literal request. A
  `Map.get(KEY)` receiver is also treated as a service read (any receiver is accepted). Tests
  cover every service of the real mapping (a call per distinct grant, reported without the grant
  and accepted with it), each form, the argument grants, what is not followed, the converse,
  exempt files, a missing manifest (no call reported, a broken mapping still reported), a mapping
  that gains a method or service, a mapping that exists and parses but is not the documented
  literal (reported) or is missing or has a syntax error (silent), that the reader returns every
  service, member, grant and argument of the real file (compared with a count from its text), and
  that the real `extensions/*` source has no report (a report there is a call that would throw
  at run time).
- `harness/extension-options-use-services` (source files of `extensions/*` workspaces, not tests):
  a type alias or interface named `*ExtensionOptions` carries the embedding app's choices, never
  run state. Each member (a property, a method, an index, call or construct signature) whose declared
  type NAMES a type a run service carries (a union, an array, a generic argument such as
  `Readonly<…>` or `Promise<…>`, an optional member, an inline literal, `import('x').Type` or a
  qualified `Ns.Type` all count) is reported once, by its name, with the service key to read instead
  (`services.get(SESSION_INFO)` in `activate`). A function-typed option counts: a method signature
  `run(s: SessionRegistry): void` and a property `run: (s: SessionRegistry) => void` are both
  reported. So is an alias whose whole body is a reference or wrapper
  (`Partial<SessionRegistry>`, reported under the alias name), an `extends` entry of an interface,
  and a generic parameter's constraint or default. Otherwise a built-in extension would again get
  from the app what a third party cannot. The service types are read at lint time from the
  `defineService<Type>('name')` calls of the extension package's
  `packages/extension/src/run-services/run-services.utils.ts` (type name → exported key; keys sharing one
  type name are joined with `or`), so a new service is covered with no edit; primitives are
  ignored. Every exported `type X = A & B` of `packages/core/src/output/output.types.ts` whose
  members are all service types (`OutputStore = OutputReader & OutputCapture`) is refused too, with
  the members' keys joined by `and`, so the whole store cannot bypass the `output:read` and
  `output:capture` grants; a missing or unparsable core file adds no such type and is no error. The registry types of the host's `Harness` type (`SessionRegistry`, `TaskRegistry`,
  `ApprovalRegistry`, read from `packages/host/src/host/host.types.ts` as for
  `harness/extension-no-runtime-registries`) are refused the same way, with their own message
  pointing at the scoped services, because the run-service keys carry scope types and no longer
  name the registries; a `Harness` file that exists but yields no registry is reported like an
  unreadable run-services file. Matching is by type name only: a name the file declares itself (a local type, interface,
  enum, class or generic parameter) is not reported, and a differently named but structurally
  identical type is a miss. It takes the `root`/`layout` options of the other layout rules. When
  the file isn't under the root (or is not a regular file), or has a syntax error, it does
  nothing without crashing; when the
  file exists but yields no `defineService<Type>` key (a renamed or wrapped `defineService`) it
  reports one error on the checked file saying so, instead of going silent. Review-only: an aliased
  or re-exported type name (`import type { X as S }`), a `typeof` query of a value and
  utility or conditional types that only resolve to a registry (`ReturnType` of one), an option typed
  `unknown`, `any` or a generic parameter and then cast, a factory parameter outside the
  `*ExtensionOptions` type, an options type composed from another type that holds a service type
  (`Base & { … }` or `type S = SessionRegistry` used as `s: S`, local or imported: only the
  `*ExtensionOptions` declaration itself is read), an options `class` (only a type alias and an
  interface are visited), and an options type not named `*ExtensionOptions`. No `*ExtensionOptions`
  in this repo carries a registry type.
- `harness/single-definition`: each `*.types.ts` (in every workspace's `src/`,
  outside tests and fakes) owns the type names it exports. The same name declared anywhere else,
  exported or not (another folder, another package, a second types file of the same package), or
  re-exported from a file that isn't its owner (`export type { X } from`, `export type * from`),
  fails with where the original lives, how to import it and how to change it (its schema, for a
  protocol type). Owners are read from the workspace on disk, so a new package, folder or type is
  covered without editing the rule.
- **Params object** (`harness/params-object`): module-level functions with more than one input take one destructured
  `params` object (`f(params: { a; b }) { const { a, b } = params; }`). Class methods and inline
  callbacks are exempt, since their caller fixes the signature; so are test files.
- **Named exports only** (`harness/no-default-export`): no default exports, so imports and renames
  stay greppable.
- **No barrels** (`harness/no-barrel`): no re-exports; import from the defining file. The one
  exception is a `*.types.ts` file re-exporting, by name, types ANOTHER PACKAGE exposes
  (`export type { A, B as C } from '@pkg/…'`): a package's public contract types file can expose
  types it builds on without a second definition, and `harness/single-definition` accepts it
  because the owner is the source. A relative source (`'./a.types.js'`), a `#` subpath import
  and an absolute path are refused even there: a types file listing its siblings' types is a
  barrel by another name. Still rejected there: `export { x } from` (a value), `export *`, `export * as ns` and `export type *`
  (a wildcard hides what is re-exported), and the inline form `export { type A } from` (a value
  re-export statement). A type re-export in any other kind (`*.utils.ts`, `*.helper.ts`,
  `index.ts`) fails too.
- **Env only in apps** (`harness/no-process-env`, `src/` files of packages; tests and apps are
  exempt): no `process.env` or `process.loadEnvFile`. An app reads env and passes `process.env` in.
- **`type`, not `interface`**, and caught errors are named `caughtError`.
- **Fail loudly** (`harness/no-silent-catch`, every workspace plus `.cursor/hooks/` and `scripts/`):
  a `catch` or `.catch()` must use what it caught: rethrow it, check its `code` or class and
  handle only what it expects, or pass it on as `cause`. Turning every error into a default
  (`[]`, `undefined`, a fresh error without the cause) fails.
- **Shared permissions** (`harness/permission-store-root`, backend source): a repo's worktrees
  share one mode and allow list, so every `read`, `setMode`, `allow` or `revoke` on the permission
  store is keyed by an inline `permissionRoot(...)` call, never by a folder's own path. It matches
  stores by name, so a store under another name, `.call` and destructuring are left to review.
- **Typed errors only** (`harness/no-raw-error`): source never builds a plain `Error`; it throws
  a class from its area's errors (each workspace's `src/errors/`, `.cursor/hooks/hooks.errors.mjs`). Tests, fakes and `scripts/` are
  exempt. The classes are listed in [the overview](../../../docs/overview.md#errors).
- **Git in tests** (`harness/git-test-env`, every workspace plus `.cursor/hooks/` and `scripts/`;
  it reads only test and fake files, by path: `__tests__/`, `testing/`, `*.test.*`, `*.fake.*`,
  `.mjs` helpers in `__tests__/` included): a call of `execFile`, `execFileSync`, `spawn`,
  `spawnSync`, `exec` or `execSync` from `node:child_process` or `child_process` (imported by name
  under any alias, through a namespace import, aliased by `const run = spawn`, or promisified with
  `promisify`) whose command is `'git'` (for `exec`/`execSync`, a string or template starting
  `git `) must pass options with an `env` that is not the process environment: `process.env`
  (also `process['env']`, `globalThis.process.env`, `global.process.env`), `undefined`, an object
  spreading it, or `Object.assign` with it as a source. TypeScript wrappers (`as T`, `!`,
  `satisfies T`, `<T>x`, parentheses) are looked through on the command, the options and the
  `env`, and a simple same-file `const` is followed (`const env = process.env`,
  `const opts = { env: process.env }`; a `const` bound to `isolatedGitEnv()` passes).
  `env: isolatedGitEnv()` (`@sheavly/runtime/testing/git-env.fake`), `spawnGit` in the root
  tests, or any other expression passes. Why: a git hook or `git rebase --exec` exports
  `GIT_DIR`, so a test that spawns git with the inherited environment runs `init`, `commit` and
  `worktree add` against the real repository. Limits (left to review): options or an `env` that
  is a `let`, a parameter, an import or a call result (trusted: it passes); `require`, a
  destructured namespace member, `import cp = require()`, a dynamic `import()`, `cp['spawnSync']`
  and a function handed on under another name; `execa`, `cross-spawn` and other libraries; a
  command held in a variable or constant, `/usr/bin/git`, `sh -c 'git ...'`,
  `exec('cd x && git init')` and any other shell string. With two arguments
  (`execFile('git', x)`) the second is taken as the argument list, so no options: reported. Git run
  indirectly (the `run_command` tool, `testProcesses`) has no rule: `testProcesses` strips `GIT_*`
  itself. Production code (`apps/terminal/src/workbook/*.helper.ts`) inherits the environment on
  purpose and is not read. Cases: `packages/eslint-config/src/__tests__/git-test-env.test.js`.
- **Logging** (source except tests and fakes; the guide is `.agents/skills/sheavly/logging.md`).
  A log call is a call of `debug`, `info`, `warn` or `error` on a receiver named like a logger
  (`logger`, `log`, `logs`, `this.#logger`, `logs.conversation(id)`, `*Logger`); a logger held
  under another name is not seen, and where an error should have been logged is review.
  - `harness/no-log-and-throw`: a `catch` (or the inline function of a `.catch(...)`) that makes a
    log call before a throw. A log after a throw is another path (`if (!(e instanceof Known))
throw e; logger.warn(…)` is fine). A function inside the catch is its own scope.
  - `harness/log-error-as-value`: the `error` field of a log call is the caught value, not
    `error.message`/`.stack`, a template, a `+` concatenation, or `String`, `errorMessage`,
    `redactDiagnosticText` or `printable` of it (called by name or as a member).
  - `harness/log-event-name`: the event (first argument) is a `LOG_EVENT.<NAME>` member, so
    every event is in a catalogue with a meaning. The derived suite
    (`src/__tests__/log-events.test.js`, `src/log-events.utils.js`) reads each workspace's
    `LOG_EVENT` and `LOG_EVENT_MEANING` from its constants files: no duplicate value, a lowercase
    dotted `<area>.<what_happened>`, a meaning of six words or more ending in a full stop, a
    meaning for every event and an event for every meaning, and no event that nothing in its
    workspace uses as `LOG_EVENT.<NAME>`.
  - `harness/no-logger-in-pure-kind`: `*.utils.ts`, `*.validator.ts` and `*.prompt.ts` neither
    import `logger.helper` (`createLogger`) nor make a log call. Building an entry
    (`createLogEntry`) and the types are pure and allowed.
  - `harness/no-failure-output-in-catch`: in an app that depends on `@sheavly/logger` (read from
    its `package.json`), a `catch` does not write `process.stderr` or `console.*`: stderr is one of
    the logger's sinks. Output through a function passed in (`log(text)`) is not seen.
- **Branded ids** (`harness/branded-ids`, in all source except tests and fakes): a zod schema
  property named `id` or `<x>Id`, and an id schema `<x>IdSchema`, is a branded zod schema
  (`z.string().brand<'SessionId'>()`), never a bare `z.string()`, so a session's id can't go where a
  tool call's does. The brand is type-only: the wire and the JSON Schemas stay plain strings.
  The same names typed `string` in a type literal, interface or inline parameter type
  (`agentId: string`) fail too, in all source except tests, fakes and `*.prompt.ts`: type them with
  the branded type (`SessionId`) made by parsing with the schema (`sessionIdSchema`, `callIdSchema`,
  `taskIdSchema`, …). Every workspace is checked. Only type members are checked: a plain function
  parameter, a class field, `id: string[]`, a `type X = string` alias and a name such as `ids` are
  not, and a `*.prompt.ts` renderer's id parameters stay plain strings by design. It cannot tell
  which kind of id a name holds: that is review.
- **Brand casts** (`harness/no-brand-cast`, type-aware, tests included): `as` to a branded type
  fails; a value gets its brand by parsing with its schema (`sessionIdSchema.parse(id)`).
- **Background work starts through a kind factory** (`harness/no-direct-task-start`, type-aware,
  source files): any access to `TaskRegistry.start` (a call, an alias, destructuring, `.call`,
  `.apply`, a string key, `prototype.start`) fails, found by the receiver's type and not by the
  name `start`. Only the `work.utils.ts` that sits beside the `tasks.service.ts` holding
  `TaskRegistry` (the runtime's `startWork`) may; tests and `src/testing` files are exempt through
  the shared config's ignores. A registry typed `any`, cast to another shape, assigned to a
  structural type that re-declares `start` or extended through a mixin is left to review, and so
  is whether reads of the shared registry pass the caller's session.
- **A provider states its file limits** (`harness/provider-states-native-limits`, source files
  except tests and fakes): an object literal or class that defines `stream` and `native` also
  defines `nativeLimits`. An adapter states the limits of its API (`{ maxImageSide }`, or
  `undefined` when it has none); a wrapper passes the wrapped provider's on, live, like `native`,
  so the loop reads the limit of the model in use. An object literal with a spread element is
  not checked, since the spread may carry it (so `{ ...provider, native }` passes whether or not
  `provider` has limits: review). Private and static class members do not count. Left to review: a
  provider built by a function that copies another, a constructor parameter property, a computed
  key that is not a literal, and a class that inherits `nativeLimits` (the rule flags it unless it
  states them itself). A wrapper that drops `native` is not a case: with no native types the loop
  sends no image.
- **Free text is escaped for the model** (`harness/no-unescaped-model-text`, type-aware, source
  files of packages, not apps): a template literal piece, a `+` or `+=` operand, or an element of
  an array given to `.join(...)`, that prints `title`, `command`, `description`, `error`,
  `status` or `reason` straight in fails when the field is a plain `string` declared by the
  protocol's task, session, node, notice, approval or output types, or by the runtime's own node,
  task or session types (`NodeRecord`, ...). It looks through what only passes a field along: an
  optional chain, `??` and `||`, the right side of `&&` (its left only decides), a conditional, a
  non-null assertion, `as` and `satisfies`; and, for `.join`, through `.filter(...)`, `.flat()` and
  `.slice(...)` to the array literal, unless the joined text is handed whole to a call
  (`escapeTags([a.error, a.output].join('\n'))`, as the task-finished notice does). So
  `${session?.title ?? id}`, which is how `message_agent` printed a title, fails like
  `${task.command}`. A union of literals the harness chose (`TaskInfo.status`) is not a plain
  string. Those fields are written by a model, a tool or an extension (an extension names its own
  work and children), and what is printed is read by the model, so a closing tag or a line that
  looks like a header would pass for the harness's own. The fix is `escapedLine(...)` (one line, no
  tag, no control character), or `escapeTags(...)` for a body whose line breaks are content
  (`@sheavly/core/text/text.utils`). A tool's own input (`input.title`, the model's words handed
  back) and a local shape are not declared by those types and are not touched; tests and
  `src/testing` files are exempt through the shared config's ignores. **Left to review and to tests
  that pass a closing tag and a newline through each place a field is printed**: a field assigned
  to a variable or destructured first, an object spread into a renderer, `JSON.stringify(task)`, a
  computed key, any call that is not an escaper (`String(...)`, `.trim()`, `.concat(...)` hide a
  field from the rule), an array mapped before `.join` or built elsewhere, text that reaches the
  model by another path than those above, fields with other names (`output`, `report`, a hook's or
  tool's error `message`), types the rule does not name (an extension's skill `description`), and
  everything in an app. It checks developer messages too: an `Error` message that prints such a
  field fails and is fixed the same way. The rule is a guardrail for the common shapes, not proof
  that no unescaped text reaches the model.
- **A task kind is not compared by hand** (`harness/no-adhoc-task-kind`, type-aware, source files
  of packages, not apps): a comparison (`===`, `!==`, `==`, `!=`, either side) or a `switch` on a
  value whose type is a union of two or more of `'task'`, `'agent'` and `'service'` fails. It reads
  the type's shape, not its name (`TaskKind` is `z.infer` of a schema), so any such union fails,
  one of a UI's own too; a check for presence (`kind === undefined`) passes. Which kinds are finite
  (held open for, grouped, awaited, waking an idle session) is decided once, by `isFiniteKind`
  (`@sheavly/runtime/tasks/work.utils`), so a new kind joins the finite machine there. Only that
  `work.utils.ts`, beside the `tasks.service.ts` holding `TaskRegistry`, may compare; tests and
  `src/testing` files are exempt through the shared config's ignores, and an app may compare kinds
  to show them apart (counting commands, agents and services is presentation, not policy). A kind
  widened to `string` or `any` first, a lookup (`Set.has`, `includes`, a record indexed by the
  kind), a type of one literal only, a union that mixes in another literal, and a comparison in a
  test are left to review.
- **A notice entry in history** (`harness/no-adhoc-notice-entry`, source files): no
  `{ role: 'notice' }` object written by hand. Whether a notice is kept in history is its kind's
  lifetime in `NOTICE_LIFETIMES` (`@sheavly/protocol/notice/notice.constants`), applied once by
  `publishNotice` (`packages/loop/src/stream-agent/notice-publish.helper.ts`), which sends the event
  and keeps the entry for a persistent kind; a writer that sends no event (restoring a reopened
  conversation's reports) uses `noticeEntries` from the same file. That helper is the one `files:`
  exception, in packages/loop/eslint.config.js. It sees an object literal with a literal role
  (plain, quoted key, `as const` or `satisfies`), so an entry built from a variable role, a
  computed key or a spread is left to review.
- **The latest request** (`harness/no-adhoc-latest-request`, source files): no
  `findLast`/`findLastIndex` looking for the last `user` entry by hand. What a request is in stored
  history is decided once, by `latestRequest`, `latestRequestIndex` and `latestPromptIndex`
  (`@sheavly/core/history/history.utils`): a stored `user` entry, never a notice, which only becomes
  a `user`-role message in what a model is sent. Code that works on a model's input says so with a
  `files:` override and its reason. It sees only this call shape, so a lookup written another way
  (a loop, a reversed copy) is left to review.
- **The main session** (`harness/no-adhoc-main-session`, source files): no `session.depth === 1`
  (or `!==`, `==`, either side). The main session is the one without a parent, defined once by
  `isMainSession` (`@sheavly/protocol/session/session.utils`). It sees only a comparison of a
  `.depth` member with the literal 1, so a depth copied into a variable first is left to review.
- **A node's id** (`harness/no-adhoc-node-id`, source files): no `nodeIdSchema.parse`,
  `.safeParse` or their async forms of a literal, a template, a concatenation, or a call that makes
  text (`randomUUID()`, `String(n)`, `.toString()`, `.concat()`, `.join()`, `.padStart()`), with or
  without a cast, `!`, `satisfies` or optional chain around it, up to two (`x as unknown as
string`). The node registry mints an id from `NodeIds` (`next(kind)`), the form is
  the protocol's (`nodeIdTextFor` builds its text and `counterOfNodeId` reads it back,
  `@sheavly/protocol/node/node-id.utils`), so a hand-built id is a second definition that drifts from
  the counter and can take the name of a channel a stored conversation holds. A value that was given
  (a channel name from a request, `params.get('node')`, an id off the wire) is parsed as it is and
  passes, and so does an id `nodeIdTextFor` made. Tests and fakes are exempt by path (`__tests__/`,
  any `testing/` folder, `*.test.*`, `*.fake.ts`). A value built in a variable first, a conditional
  around a built value, more than two wrappers, a schema reached by another name (an aliased import,
  `.array()`, `.pipe`) and a helper that builds the text elsewhere are left to review; a cast of the
  built value to the id type itself is `harness/no-brand-cast`'s.
- **Approvals no longer waiting** (`harness/no-adhoc-unknown-approval`, source files): no
  `'unknown_approval'` string (a plain template literal of it too). A UI's answer that finds its approval gone (answered elsewhere, or
  its call interrupted) is a normal end, forgiven once by `answerWhileWaiting`
  (`@sheavly/client/approvals/approvals.helper`), which the terminal's chat and the workbook's
  `CheckApprovals` both use. The code that defines or produces the error code is a `files:`
  override with its reason: the client helper itself, the protocol's error list and the backend's
  error mapping. It matches the literal, so the code read through a variable is left to review.
- **Instruction context** (`harness/no-direct-instruction-context`, source files): no import of
  `instruction-context.helper` (`appendInstructionContext`). An instruction source is an
  `InstructionSource` built with `createInstructionHook`, which resolves the working root each turn
  and owns the dedup; its own file
  (`packages/core/src/instruction-context/instruction-source.helper.ts`) is the one `files:`
  exception, in core's eslint.config.js. It matches the import, so a copy of the helper's text written by hand is left
  to review.
- **Instruction source reads** (`harness/no-raw-fs-in-instruction-source`, source files): a file
  that imports the instruction factory or its types (`instruction-source.helper`/`.types`) does not
  import `node:fs` or `node:fs/promises`. An instruction source's folder can be the agent's choice
  (a working root), so its reads go through `readConfinedFile`
  (`packages/workspace/src/instruction-context/confined-read.helper.ts`): real path inside the boundary, never `.env*`,
  no link swapped after the check. The skills source (`@sheavly/coding`) is the one `files:`
  exception, in the coding extension's eslint.config.js, since it reads folders fixed at build time. `instruction-source-rules.test.js` pins where the rule and
  `harness/no-direct-instruction-context` are on and off. A source that reads through a helper
  that itself uses `node:fs` is not seen: the rule looks at the source file's own imports.
- **Locked changes** (`harness/no-raw-serial-queue`, source files): no `new SerialQueue()`. A store
  that reads a file and writes it back whole changes it through `LockedChange`
  (`packages/storage/src/serial-queue/locked-change.service.ts`): a queue in the process plus a
  lock file across processes, so two processes on one `~/.sheavly` lose no update. The primitive,
  the append-only `AppendLog` and the profile registry's queue are the three `files:` exceptions in
  `packages/storage/eslint.config.js`; `no-raw-serial-queue.test.js` pins where the rule is on and
  off. It sees the construction only, so a queue passed in from elsewhere, or a lock written by
  hand, is left to review.
- **The model fetch** (`harness/no-raw-model-fetch`, source files):
  - **What it rejects:** a `fetch` written in a `createDefaultRegistry({ … })` or
    `new AdapterRegistry({ … })` call must be `createModelFetch()`
    (`packages/providers/src/http/model-fetch.helper.ts`). Passing no deps is fine, since the
    registry uses the model fetch by default.
  - **Why:** Node's global `fetch` sends a TLS ClientHello that spans two TCP segments on Node
    22.20+, 24.5+ and 26, and gateways that read only one (Azure AI Foundry) reset it.
  - **Where it's off:** tests and fakes are exempt by file role, since they pass a fake.
    `no-raw-model-fetch.test.js` pins where it is on and off.
  - **What it sees:** the names as written, called directly or as a member
    (`providers.createDefaultRegistry`), with `fetch` as a plain or quoted key.
  - **What it can't see:** deps held in a variable or spread in, a renamed import of either name,
    a subclass's `super({ fetch })`, or a registry built another way. These are left to review.
    A renamed `createModelFetch` is flagged, so import it by its name.
- **No global fetch in the providers** (`modelFetchConfinement`, the providers workspace's
  source, spread into `packages/providers/eslint.config.js`):
  - **What it rejects:**
    - Node's global `fetch`, called or passed (`fetch(…)`, `const send = fetch`), through
      `no-restricted-globals`.
    - The same through `globalThis`, `global`, `self` or `window`, including
      `globalThis['fetch']` and `const { fetch } = globalThis`, through
      `no-restricted-properties`.
    - The other ways to open a connection: an import of `undici` (its own `fetch` or `request`
      uses its default pool) or of `http`, `https`, `http2`, `tls` or `net`, through
      `no-restricted-imports`.
  - **What it allows:** a local binding named `fetch`, such as `sendRequest`'s parameter or a
    destructured dep, since it isn't the global. A model call goes through the injected
    `deps.fetch`.
  - **Where it's off:** tests and fakes. The model fetch's own file
    (`packages/providers/src/http/model-fetch.helper.ts`) is the one `files:` exception, for the
    imports only.
    `model-fetch-confinement.test.js` pins the rejections, and checks that every providers source
    file resolves the rules with these options, so an override that drops them fails.
  - **What it can't see:** a key held in a variable (`globalThis[name]`), a chained or sequence
    object (`globalThis.globalThis.fetch`, `(0, globalThis).fetch`), or `Reflect.get(globalThis,
'fetch')`.
- **No tree in the host's subscription code** (`conversationChannelConfinement`, the host
  workspace's `src/subscriptions/**`, spread into `packages/host/eslint.config.js`):
  - **What it rejects:** an import of `TreeChannelWriter` (`@sheavly/runtime/nodes/tree-channel-writer.service`)
    or of `TREE_CHANNEL_NAME`, a plain import or a type import, through `no-restricted-imports`.
    The host serves the conversation's own channels by the name a request gives, through
    `ConversationChannels` and `isConversationChannel`, so a channel added to the family is served
    with no change in that folder.
  - **What it allows:** the family (`ConversationChannels`, `isConversationChannel`) and the
    other exports of the same modules, such as `MAX_TREE_NODES`.
  - **Where it's off:** the tests of that folder, which build the tree writer to exercise the
    family, and the rest of the host, which reaches what only the tree has (the notices it tells
    the tree, `GET /tree`) through `Harness.treeChannel`.
    `conversation-channel-confinement.test.js` pins the rejections, and checks that every file of
    the folder resolves the rule with these options, so an override that drops them fails.
  - **What it can't see:** a tree named by a string (`'tree'`) or reached through a renamed import
    of the harness; those are left to review.
- **A UI runtime that runs in any UI** (`frameworkAgnosticConfinement`, the `ui-runtime`
  workspace's `src/**`, spread into `packages/ui-runtime/eslint.config.js`):
  - **What it rejects:** an import of `react`, `react-dom`, `ink`, `@sheavly/client`, any Node
    built-in (`node:*`, and the bare names read from `node:module`'s `builtinModules`, with their
    subpaths) and each module's subpaths, a type import included, through `no-restricted-imports`;
    a dynamic `import()` and any use of `require` (`globalThis.require` too), through
    `no-restricted-syntax`, and `process.getBuiltinModule`, through `no-restricted-properties`,
    which would load a module past the static patterns; the same call through another object
    (`globalThis.process.getBuiltinModule`, a computed key) is a `no-restricted-syntax` selector. An
    import of a fake or of a `testing/` path is refused too. `harness/imports` already refuses `@sheavly/client` for a workspace that
    does not depend on it (and the layout check refuses a package depending on a transport); the
    rule says why and holds if that were ever changed.
  - **What it allows:** the protocol, `@sheavly/ui`, `zod`, the package's own modules, a sibling
    folder named like a built-in (`./events/…`: bare names are exact `paths`, not patterns), and a
    package that merely starts with a name (`inkjs`, `nodemailer`).
  - **Where it's off:** `__tests__` folders, `*.test.*` files and `*.fake.*` files only, not every
    file in a folder named `testing`: a test reads the fixture JSON with `node:fs`, and a fake
    imports the test runner. A source file cannot reach `node:` through a fake, because it may not
    import one (the fake is excepted, its importer is not).
    `framework-agnostic-confinement.test.js` pins each refusal and what is allowed, checks that
    every source file of `packages/ui-runtime` resolves the rules with these options, and lints
    a file of the package through its real config, so an override that drops them fails.
  - **What it can't see:** a dependency of a dependency that imports one of these, and a Node
    global such as `process` or `Buffer`, which a browser does not have: those stay with review.
    Forms that need deliberate evasion also pass (it is a guard against accidents, not a
    sandbox): a method name held in a variable (`process.getBuiltinModule` read through a `const` key), a
    destructure from `globalThis.process` (`const { getBuiltinModule } = globalThis.process`),
    `(0, eval)('require')`, a key built by concatenation (`globalThis['req' + 'uire']`) and a bare
    side-effect import of a relative `testing` path with no subpath (`import '../testing'`).
  - **To opt another package in:** spread the block into that package's `eslint.config.js`, after
    `baseConfig({ tsconfigRootDir: import.meta.dirname })`:
    `import { baseConfig, frameworkAgnosticConfinement } from '@sheavly/eslint-config';`
    then `export default [...baseConfig({ … }), frameworkAgnosticConfinement];`. It needs the
    package's source in `src/` (the block's `files` are `src/**`), tests in `__tests__/` and fakes
    named `*.fake.ts` (the only files left out), and no Node, framework or client import in the
    rest; anything such a package needs from the environment is a port its app passes in. Add a
    case to `framework-agnostic-confinement.test.js` that the package's source resolves the rules.
- **A React binding that runs under every React renderer** (`reactBindingConfinement`, the
  `ui-react` workspace's `src/**`, spread into `packages/ui-react/eslint.config.js`): the same block
  as `frameworkAgnosticConfinement`, built from the same function (`confinementFor`), with `react`
  and its subpaths (`react/jsx-runtime`) allowed.
  - **What it rejects:** an import of a renderer (`react-dom`, `ink`, `react-native`,
    `react-reconciler`), a test renderer or tool (`react-test-renderer`, `ink-testing-library`: only
    the package's fakes may use them), `@sheavly/client` or any Node built-in, with their subpaths,
    and the same ways round the static imports: `import()`, `require`, `process.getBuiltinModule`,
    and an import of a fake or a `testing/` path.
  - **Where it's off:** `__tests__` folders, `*.test.*` and `*.fake.*` files, as for the runtime.
  - **What lint does not hold:** which packages the binding's manifest lists (that `react` is a peer,
    and not a dependency) is not lint. `react-binding-confinement.test.js` pins each refusal and what is allowed, that every source file
    of `packages/ui-react` resolves the rules with these options, and lints a file of the package
    through its real config. Not covered: a renderer reached through a dependency of a
    dependency, and the one React major across the apps (the terminal's `react` and the web UI's
    must resolve the same version: review only).
- **The old forms are imported only by the format steps that move them** (`harness/no-old-stream-dynamic-import`
  and `streamConfinementFor`, a config block `baseConfig`
  adds to every workspace with that workspace's own list of readers: a
  `@typescript-eslint/no-restricted-imports` and the dynamic import rule, with a message each; the
  import rule is the TypeScript one and the dynamic import check a `harness/*` rule so that the
  confinements, which set `no-restricted-imports` or `no-restricted-syntax` for their own folders,
  cannot replace them there). The old stream (`stream.jsonl`, the file a conversation stored
  before the channels still has on disk) is read by the two format steps that move it: its
  schema, the mappings of the shapes older releases wrote, the readers over the port's
  `readTextLines` and the reader of the oldest `history.json` are the `stream-form-*` files in
  `packages/runtime/src/format-steps/stream-to-channels/`, frozen there, and the tree for channels
  step reads the same stream with them. No store port serves the stream. The runtime's exports map
  does not hide these files (its `./*.utils`, `./*.constants` and `./*.types` patterns reach
  them), so the `stream-form*` pattern of this rule is what stops an outside import. One list of module names in
  `stream-confinement.js` makes both the import globs and the dynamic import patterns, so they
  cannot drift.
  - **What it rejects**, in the source of every workspace (`src/**`): an import or re-export
    (a type import included) of a `stream-form*` file, or of what storage keeps to read the other
    old form (`legacy-effort/*`, the profile and index files written before "mode" became
    "effort"), by package path or by a relative path; and the same modules as `import('…')` with a
    string literal or a template without expressions, and as an `import('…').T` type.
  - **Where it's off:** tests and fakes by their place
    (`__tests__/`, `*.test.*`, `*.fake.ts`, `testing/`, and all of a test-only workspace; a
    non-fake file in a `testing/` folder is exempt too, since the file-kind policy requires fakes
    there); and each file listed in `stream-confinement.js` for its own workspace (the same
    relative path in another workspace is not exempt), which reads an old form and says in a
    comment what removes it: the runtime's two format steps that read the old stream and the
    pre-channel builder the first wraps (which takes the entry type), and storage's
    `legacy-effort/` and the stores that load the profile and index files with it. Core, the
    host, the backend and the terminal have no entry: their replay and renderer read channels
    only. A new reader of a stored old form is added to that list with its reason.
  - **What it can't see:** a type reached by inference (`ReturnType<…>`, a value whose type is a
    `LegacyStreamEntry`), a specifier built at run time (`import(name)`, a template with an
    expression), `createRequire`, and a barrel re-export (the repo has none: `harness/no-barrel`).
    `stream-confinement.test.js` pins each refused form (`import type`, `export type … from`,
    `export * from`, `import()`, `import('…').T`), each allowed location, that no other format
    step is exempt, that tests and fakes are free, that a path is exempt only in its own
    workspace, that it holds in the folders whose own confinement sets the import or syntax rule,
    and that every listed path exists in its workspace.
- **A conversation store is opened, never built** (`harness/no-raw-conversation-store` and
  `rawStoreConfinementFor`, a config block `baseConfig` adds to every workspace with that
  workspace's own list, in `raw-store-confinement.js`). The raw `FileConversationStore`
  (`@sheavly/storage`, `conversation-store/conversation-store.service`) is private to the format
  chain: application code gets a store from `openConversationStore`
  (`conversation-format/open-conversation-store.helper`), whose decorated store makes each
  conversation current (the version in its `format.json`, the steps of `FORMAT_STEPS`) before any
  read or write and refuses one stored in a newer form. A module that built the raw store would
  read and write conversations nothing checked or upgraded. It is a selector rule of the `harness`
  plugin, so no other confinement's options replace it for a folder.
  - **What it rejects**, in the source of every workspace: an import or re-export (a type import
    included) of the module, by package path or a relative path with or without `.js`; the same
    module as `import('…')` with a string literal or a template without expressions, and as an
    `import('…').T` type; `import x = require('…')` and a `require('…')` call with a string
    literal. The message says what to do: obtain a store with
    `openConversationStore`; the raw `FileConversationStore` is private to the format chain.
  - **Where it's off:** tests and fakes by their place (as for the old stream), and each path in
    `RAW_STORE_USERS` for its own workspace (the same relative path in another workspace is not
    exempt): in storage, the format chain (`src/conversation-format/**`, which makes the raw store
    and decorates it) and the store's own folder (`src/conversation-store/**`); in the backend, the
    format census's read-only view
    (`apps/backend/src/format-census/read-only-store.service.ts`, that one file), which reads through the raw
    store and throws on every write, since a decorated store would upgrade the conversation before
    the steps' checks look at it.
  - **What it can't see:** a type reached by inference (`ReturnType<…>`), a specifier built at run
    time, `createRequire`, a subclass of the raw store that is imported under an
    allowed path and handed on, and a store built in a test and passed into application code (tests
    are free). `raw-store-confinement.test.js` pins each refused form, what is allowed, where the
    rule is on and off for real files of the workspaces, and that every listed path exists.
- **Histories are read through the `HISTORY` run service** (`harness/no-raw-history-access` and
  `rawHistoryConfinementFor`, a config block `baseConfig` adds in `raw-history-confinement.js`,
  for `packages/tools` and every `extensions/*` only). The host scopes the `HISTORY` service
  (`services.find(HISTORY)` in `activate`, grant `history:read`) to the calling session's subtree.
  A raw `HistoryLog`, `ConversationStore` or `HistoryAccess`, or a `logOf` option that returns a
  log, can read every session, so a tool or extension that takes one is no longer confined. It is
  a selector rule of the `harness` plugin.
  - **What it rejects**, in the source of those workspaces: an import or re-export of `HistoryLog`,
    `ConversationStore` or `HistoryAccess` from any module (a type import, an alias and
    `export type … from` included, since a type import is how an option gets typed); the name in
    an `import('…').T` type, in `import x = require()`, and destructured from `await import('…')`
    or `require('…')`; a property signature, method signature, property, object property,
    destructured binding or parameter named `logOf`. The message says to read histories through
    the `HISTORY` run service, scoped to the calling session's subtree, and that the raw log and
    the store belong to the host and the app.
  - **Where it's off:** every other workspace (host, storage, core, runtime, apps), which own or
    hand out the log and the store; and in the two it covers, tests, fakes and `testing/` folders
    by their place, as for the raw store.
  - **What it can't see:** a type reached by inference (`ReturnType<…>`), a name reached through a
    namespace import (`t.HistoryLog`), a key built at run time, and a raw log handed in under
    another name and typed with something else. Review covers those.
    `raw-history-confinement.test.js` pins each refused form, what is allowed, and where the rule
    is on and off for real files.
- **Reading a model reply** (`harness/no-handrolled-reply-reader`, source files): no import of the
  SSE reader (`http/sse.utils`). A protocol gives `readReply`
  (`packages/providers/src/http/reply-reader.helper.ts`) its `parse`, `step` and `finish`, so
  unknown events, a cut-off stream, an abort and the final `done` behave the same in every
  protocol. The shared reader is the one `files:` exception, in `packages/providers/eslint.config.js`;
  `no-handrolled-reply-reader.test.js` pins where the rule is on and off. It sees the import only,
  so a reader that reads the body another way (`response.body.getReader()`) is left to review.
- **Sending a model call** (`harness/no-handrolled-model-send`, the providers workspace's source,
  enabled in `packages/providers/eslint.config.js`): no call of a `fetch` (`config.fetch(…)`,
  `deps.fetch(…)`, a destructured `fetch(…)`, a call through a quoted
  property name (`deps['fetch']`), and `.call`, `.apply` or `.bind` on either). It does not see a
  template-literal key, an optional chain (`deps.fetch?.call`) or `Reflect.apply`: review. A model call goes out through `sendRequest`
  (`packages/providers/src/http/request.helper.ts`), read with `yield*`: its retries, its wait for a lost connection (with
  the `model_connection` reports a provider streams), its response timeout and its signing. A
  protocol that calls the injected `fetch` itself fails the run on the first network error instead
  of waiting for the connection, and its reports never reach a UI. `request.helper.ts` and
  `connectivity.helper.ts` (a bare `HEAD` probe) are the two `files:` exceptions;
  `no-handrolled-model-send.test.js` pins where the rule is on and off. It does not see a `fetch`
  passed on and called elsewhere, or held in a variable under another name: review.
- **Provider policy** (`harness/no-handrolled-provider-policy`, the providers workspace's source,
  enabled in `packages/providers/eslint.config.js`): no `getReader()`, no `'retry-after'` string
  and no `item.source ===` comparison. A body is read by `readReply`, a wait is decided by
  `retry-policy.helper.ts`, and stored reasoning is checked by `ownReplay`
  (`packages/providers/src/http/replay.utils.ts`). `retry-policy.helper.ts` (reads the header),
  `replay.utils.ts` (compares the source) and `stream-chunks.helper.ts` (the one place a reply's
  body is read with a reader, so it can be cancelled when it goes silent) are the three `files:`
  exceptions; `no-handrolled-provider-policy.test.js` pins where
  the rule is on and off. It matches these spellings only: a status compared as a number
  (`=== 429`), or a header name held in a variable, is left to review.
- **Command deadlines** (`harness/no-adhoc-command-deadline`, the process package's
  `packages/process/src/process/`, enabled in `packages/process/eslint.config.js`): no `AbortSignal.timeout`, no
  `setTimeout` and no `setInterval`. "Timed out" for a command or a script is `withDeadline`'s
  (`packages/process/src/process/deadline.helper.ts`): the deadline aborted and the caller did
  not. `deadline.helper.ts` is the one `files:` exception; `no-adhoc-command-deadline.test.js`
  pins where the rule is on and off, and the gaps it leaves to review: it matches the plain
  spellings only, so a renamed import (`setTimeout as sleep`), `globalThis.setTimeout`,
  `AbortSignal['timeout']` and a `timeout` option handed to a child process are not caught. It
  covers the process folder only: other command timeouts (the `timeout:` of the checkout and
  worktree helpers) are review too.
- **Tool inputs** (`harness/tool-schema-node-ids`, the `*.tool.ts` files of `packages/tools/src`
  and the extensions' `src`, enabled by `baseConfig` for those workspaces; none in tests): no
  `taskIdSchema` or `sessionIdSchema` anywhere in the file, and no `taskId`, `task_id`,
  `sessionId`, `session_id` or `session` field in the inline object argument of `z.object`,
  `z.strictObject`, `z.looseObject`, `.extend({ … })` or `.merge(z.object({ … }))`. `task` is not
  a key: the sub-agent tool takes the text of the work under that name. A tool addresses work by
  node id (`nodeIdSchema`): a task id or a session id is an internal id the model never holds.
  `baseConfig` (`base.js`) enables the rule for `packages/tools` and the extensions; the one
  `files:` override, in `packages/tools/eslint.config.js`, exempts
  `packages/tools/src/history/history.tool.ts`: `search_history` and `read_history_entry` take a
  `session` id because search hits show session ids, and moving them to node ids is a separate
  change. `tool-schema-node-ids.test.js` pins where the rule is on and off. No rule hint
  (`rule-hints.js`) was added: the hint test fails for a rule that is off in its probe workspace.
  Not covered:
  - a shape built outside `z.object` (a variable passed in);
  - an `id: z.string()` field that the handler treats as a task id;
  - schemas outside `*.tool.ts` files, and `apps/*`;
  - a schema fragment imported from another file.
- **Ctrl+C** (`harness/no-adhoc-ctrl-c`, the terminal app's source, enabled in
  `apps/terminal/eslint.config.js`): no `.on('SIGINT', …)`, `.once`, `.addListener` or
  `.prependListener`. A press is `interruptOnCtrlC`'s
  (`apps/terminal/src/interrupt/interrupt.helper.ts`): the same-keypress window, one force-quit
  policy that runs the caller's cleanup before the process exits 130, and the `stop` that says what
  the press found. `interrupt.helper.ts` is the one `files:` exception; `no-adhoc-ctrl-c.test.js`
  pins where the rule is on and off. It matches a literal `'SIGINT'` only, so a signal name held in
  a variable, and the screen's raw `ctrl+c` key (which is not a signal), are left to review.
- **The terminal's `SafeText`** (`harness/no-safe-text-cast`, `harness/no-trusted-safe-text`, `harness/no-view-ink-text`, `harness/no-view-ink-input`, `harness/no-view-output` and `harness/no-view-imports`, the terminal app's source only,
  enabled by `safeTextConfinement`, a list of config blocks the app spreads into its config; each
  is a rule of its own, so a folder that sets its own `no-restricted-*` options does not drop them).
  The type (`apps/terminal/src/render/terminal-text.types.ts`) refuses a raw string where a view
  draws text; these rules hold what a type cannot. (1) A cast (`as`, `<T>x`, `as unknown as T`)
  to a type that holds a `SafeText` reference anywhere (`SafeText`, `SafeText[]`,
  `SafeText | undefined`, `readonly SafeText[]`, `Array<SafeText>`, `Record<string, SafeText>`,
  `[SafeText]`, `SafeText & {}`, `{ text: SafeText }`, `t.SafeText`) is refused in every file but
  the producer, `apps/terminal/src/render/terminal-text.utils.ts`; `x satisfies SafeText` and
  `x as string` are allowed. Importing the type under another local name (`import type {
SafeText as S }`, `import { type SafeText as S }`) is refused too, as the alias would hide the
  cast from the rule. (2) The name `trustedSafeText` as an identifier (an import under any
  alias, a call, `ns.trustedSafeText`), an import or export specifier written as a string, a
  computed member (`ns['trustedSafeText']`) or a re-export is refused everywhere but the producer and `apps/terminal/src/views/code-rows.utils.ts`, which
  styles escaped code. (3) In `apps/terminal/src/views/`, Ink's `Text` is imported (or re-exported,
  under any alias) only by `view-text.component.tsx`, the primitive that takes `SafeText`, and by
  the five files that draw a `<Text>` of text this module escaped: `view-link`, `view-runs`,
  `view-painted`, `view-frame` (the header) and `divider`; tests and fakes of the views are
  exempt. Any other view gives `ViewText`, `ViewRow` or `ViewPaintedRow` a `SafeText`. (4) A file of
  `views/`, tests and fakes included, imports no input hook (`useInput`, `useFocus`,
  `useFocusManager`, `usePaste`, `useStdin`, `useApp`), nor Ink whole (`import * as ink`, a default
  import, `export * from 'ink'`, `import('ink')`, a default import of a subpath such as
  `ink/build/components`), which would hide them; the message tells both what to do (name
  the hooks' absence, import the names you draw with from `ink` itself): the catalogue is inert
  until terminal interaction exists. (5) A file of `views/`, tests and fakes included, writes
  nowhere but into the frame it returns: no `process.stdout` or `process.stderr` (a member, a
  computed key written as a string or as a template literal without placeholders, an import of
  `node:process`), no `console` member, no `process` or `console` taken as a value (`const p =
process`, which also refuses a destructuring of `process`; an assignment, an argument, a spread
  argument, an object property value, an array element, a branch of `?:`, `||`, `&&` or `??`), no
  `globalThis.console` or `globalThis.process`, and no import of `node:console`. Left to review:
  a stream a view is handed from elsewhere, `Reflect.get(globalThis, 'process')`, a computed key
  that is not a literal, `new Function` and `eval`. A parameter or a variable named `console`
  is read as the global (a false positive: rename it). (6) The source of `views/` (tests
  and fakes are exempt: they render with `renderToString` and set the terminal's capabilities)
  imports only `Box` and `Text` from Ink (`Text` is also confined by clause 3), and only
  `visibleWidth` from `@earendil-works/pi-tui`; any other name, the library taken whole
  (`import * as`, a default import, `export *`, `import()`) or a subpath of it is refused, and
  Ink taken whole is refused here as well as by clause 4. It also refuses a host element created
  by its tag, `createElement('ink-text')` or `<ink-text>` (a string or template that starts
  `ink-`); a tag held in a variable is left to review. It also refuses a load by a route the
  lists do not read: `require(...)` of anything, `import x = require(...)` and `createRequire`
  (imported, called or taken as a member); `process.getBuiltinModule` and `module.require` are
  left to review. The lists are in `packages/eslint-config/src/safe-text-confinement.js`,
  so a new exception is a reviewed edit there. `safe-text-syntax.test.js` pins each selector (what
  it refuses, what it passes) and `safe-text-confinement.test.js` lints the real terminal config,
  warming its typed program once, for each clause in an allowed file, a refused one, a test, a
  file outside `views/` in the folders that set their own restrictions, and the other
  workspaces. Not covered, and left to review: a cast through an alias of the type made by a
  declaration (`type Escaped = SafeText; raw as Escaped`), a generic call that casts (`id<SafeText>(raw)`: a
  selector sees the type argument but cannot tell it from `new Map<string, SafeText>()`), the
  name `trustedSafeText` reached by a destructured computed key or held in a string that is then
  used as a key, a value typed `any` or reached by `as never`, a
  component that renders an unescaped string by a route no selector sees (a string handed to
  `<Text>` in a file on the list, `String.raw`, a `ReactNode` built elsewhere, an `ink-text` tag
  held in a variable), and a relative import of an Ink file by path.
- **The web UI's page** (`harness/no-web-html-injection`, `harness/no-web-dynamic-code`, `harness/no-web-storage`, `harness/no-web-testing-import` and `harness/no-web-document-keys`,
  the source of `apps/web-ui` only; only tests and fakes, named as such, are exempt): the page
  runs in the user's browser under a policy with no inline script and Trusted Types, and the
  gateway beside it has no use for the same things, so the whole of `src/` is held to five
  rules, one per family so a `files:` override can switch one off with its reason. A file is
  exempt by its exact name, never by the folder it is in: a file in a `__tests__/` folder, a
  name that ends in `.test.ts` or `.test.tsx`, or one that ends in `.fake.ts` or `.fake.tsx`. A
  name with further dotted segments (`y.fake.helper.ts`, `z.fake.utils.ts`, `x.test.helper.ts`)
  is not a test or a fake and is linted like production, as is a helper in a `testing/` folder
  that is not a fake, since production can import both. (1) HTML from a string: the names `innerHTML`, `outerHTML`, `insertAdjacentHTML`,
  `setHTMLUnsafe`, `parseHTMLUnsafe`, `createContextualFragment`, `srcdoc`, `srcDoc` and
  `dangerouslySetInnerHTML`, as a member (a dot, optional chaining, a literal or template key),
  as a property of an object or a destructuring pattern, or as a JSX attribute; `document.write`
  and `document.writeln` (a member, a computed literal, `window.document.write`, a destructuring
  of `document`); `setAttribute` with `srcdoc` or an event handler as its first argument, in any
  case (`'SRCDOC'`, `'OnClick'`: `on` followed by letters only, so `'online'` is a false
  positive accepted on purpose, while `'data-online'` and `'aria-label'` are not matched);
  `document.open()`; and keeping `document` in another variable (`const d = document`,
  `d = document`, `const d = window.document`, `const { document: d } = window`, also through
  `globalThis`, `self` and `top`), which would hide the last two from the rule.
  (2) Code from a string: `eval` (a call, an alias, `(0, eval)`, a member or a destructuring of a
  global object), `Function` as a value anywhere (`new Function(...)`, `Function(...)`,
  `const F = Function`; the type, `Function.prototype` and `instanceof Function` are not one),
  a string, a template or a concatenation with a string literal given to `setTimeout` or
  `setInterval` (also through a global object), and `createElement('script')`. (3) Web storage:
  `localStorage` and `sessionStorage` as an identifier, a member of a global object (a dot, a
  literal or a template key) or a destructuring of one, and a write to `document.cookie`. The
  global objects are `window`, `globalThis`, `self`, `top`, `parent` and `frames`, and a member
  that leads to one: `window.top`, `document.defaultView` and `frame.contentWindow`. A member, a
  property key or a declared field that only happens to share a name (`obj.eval()`,
  `{ localStorage: 1 }`, `type Stores = { localStorage: Storage }`) is not one; neither is a
  word in a comment, a string or JSX text. (4) Test helpers: a relative import, re-export or
  dynamic import (a string literal, or a template literal with no expression) of a path with a
  `testing` folder in it, or whose last segment has a `.fake` or `.test` dotted segment
  (`y.fake`, `y.fake.js`, `y.fake.helper.js`, `x.test`, `x.test.helper.js`), in source; a fake of
  another workspace is `harness/imports`'s (`fakeInSource`). (5) Keys on the whole page
  (`harness/no-web-document-keys`): `addEventListener` of `keydown`, `keyup` or `keypress` on
  the page: `document`, `window`, `globalThis`, `self`, `top`, `parent`, `frames`, and what leads
  to them (`document.body`, `document.documentElement`, `document.defaultView`,
  `x.ownerDocument`, `window.parent`, `window.top`, `frame.contentWindow`,
  `frame.contentDocument`), written with a dot, a computed literal or optional chaining, with the
  event as a string or a template with no part; the same with an event name that cannot be read
  (a variable, a template with a part); a bare `addEventListener(...)` (the window's own); the
  method taken from the page to be called later, with `.call`, `.apply` or `.bind`, held in a
  variable or passed on (`document.addEventListener.call(...)`, `const add =
window.addEventListener`, `addEventListener.call(window, ...)`) or taken out in a pattern
  (`const { addEventListener } = document`, `({ addEventListener: add } = window)`); and an
  assignment to `onkeydown`, `onkeyup` or `onkeypress` of one of them. The page held in a
  variable is refused too, as it hides all of the above: `const d = document`, `const w =
window.parent`, `d = document.defaultView`, `const { document: d } = window` (the member must
  be a member of a page name, so `rect.top` and `props.parent` are fine). A page-wide key
  listener hears what the user types into anything, so a live view's keyboard capture, which has
  to stop each key before the page's shortcuts see it, is the one place that has one:
  `apps/web-ui/src/catalogue/captured-keys.helper.ts`, switched off by name in the confinement
  block (`DOCUMENT_KEYS_FILE`), and a file of that name anywhere else is not the exception. A key
  listener on an element a component owns (`onKeyDown`, a ref's `addEventListener`) and any
  other event on the page (`blur`, `visibilitychange`, `hashchange`) are fine. What stays with
  review: the method reached through `Reflect.get` or a computed name built at run time,
  `EventTarget.prototype.addEventListener.call(document, ...)`, the page reached through a
  function's return or a property the rule does not know. Order matters too: the capture's `stopImmediatePropagation` keeps a key
  from every listener that comes after it, and the capture listens on the window in the capture
  phase, the first place a key passes, so only a window capture listener registered before it
  would hear a key first; the web UI registers none (every other `addEventListener` of its source
  is for another event, or on an element), which this rule keeps true for key events, and React
  listens on the root element, below the window. A browser extension's listener is out of reach
  of any of this. The block is
  `packages/eslint-config/src/web-ui-confinement.js` and the selectors are
  `packages/eslint-config/src/rules/web-document-keys-syntax.js`; `web-html-syntax.test.js` pins each form
  (valid and invalid) with a RuleTester, and `web-ui-confinement.test.js` lints a snippet of each
  sink as a file of the app's source, as a helper in a `testing/` folder and as a test or a
  fake, and every current file of the app's source.
  The rules are a best-effort guard for the cheap and likely patterns, not a proof. The page's
  Content-Security-Policy (no `unsafe-eval`, no `unsafe-inline`, Trusted Types) is the backstop
  for what they miss. Beyond what the issue named the rules also refuse `srcdoc`,
  `setHTMLUnsafe`, `parseHTMLUnsafe`, `createContextualFragment`, string timers, a `script`
  element, `setAttribute` of markup, `document.open()` and `document.cookie` writes, because
  each is one more way to turn a string into markup, code or a stored secret. Inherent gaps, left
  to the policy and to review: a name built at run time (`el['inner' + 'HTML']`), `Reflect.get`
  and `Reflect.set`, a key held in a variable, a global object held in a variable
  (`const w = window; w.eval(x)`) or reached by a call, `document` passed as an argument or a
  parameter default (only a variable, an assignment or a destructuring is refused), the constructor reached
  through a function (`(() => {}).constructor('code')`: no selector can tell it from any other
  `constructor`), a string timer whose string is built by a call (`['a'].join('')`), a
  `javascript:` URL, an `import()` of a `data:` URL, `setAttributeNS`, other stores
  (`indexedDB`, the Cache API) and a read of `document.cookie`. Outside the rules' scope are
  `vite.config.mjs`, `index.html` and the files of a `public/` folder (none is under `src/`);
  what guards the built `index.html` is `apps/web-ui/src/shell/__tests__/bundle-build.test.ts`,
  which builds the page and refuses an inline script or style in it.
- **Is inside** (`harness/no-dotdot-prefix`, every file): no `relative.startsWith('..')`, which
  also matches a folder named `..x/`. Use `isInside` (`@sheavly/workspace`'s
  `workspace/workspace.utils`), or compare `relative === '..' || relative.startsWith(`..${path.sep}`)`.
- **Presence** (`harness/no-presence-in-view-writing`, all of `packages/extension/src` except
  tests and fakes): nothing in the extension package reads presence, the aggregate of the UIs
  attached that an extension reads through `context.ui.presence()` and `onPresence`, but the one
  module that builds it (`packages/extension/src/ui/ui-presence.utils.ts`, the one `files:` exception, in
  packages/extension/eslint.config.js). A view is the same for every UI, and a views channel that
  differed for each audience could not be replayed (the host never tailors views per subscriber).
  So the composition (`ExtensionCapabilities`) is covered too: it holds the module's
  `createExtensionPresences` and spreads what it makes, and names no member of presence. Refused:
  an import of that module as a whole (`import * as`, a default, `import()`, a re-export), an
  import of `createUiPresence`, `copiedPresence` or the source's types (`ExtensionPresenceSource`, `ExtensionPresence`, `PresenceCapability`,
  `PresenceListener`, `Presence`), and any member named `presence` or `onPresence`: a call, an
  alias (`const p = ui.presence`), a computed key (`ui['presence']`), a destructuring
  (`{ presence }`) and a re-export of the name. `no-presence-in-view-writing.test.js` pins what it
  accepts and refuses, and where the config applies it;
  `apps/backend/src/api/__tests__/view-not-tailored.test.ts` is the executable guard of the
  behaviour: it does every call of `context.ui` with nobody attached and with two UIs, and compares
  the stored views and the snapshot byte for byte. Out of scope, left to review: presence read
  through another name, `Reflect.get`, a key built as a template literal, a re-export through
  another file, and the view writers of the host and the runtime (`packages/host`,
  `packages/runtime`), which the rule does not cover because none reads presence today: the
  closing test is the guard there.
- **Live frames never stored** (`harness/no-live-frames-in-storage`, `packages/extension/src/live`
  and `packages/host/src/live`, tests and fakes exempt, turned on by those two packages'
  `eslint.config.js`): a live frame is presentation, not record, and the one documented replay gap is
  that none is stored or replayed (the poster a view keeps is what replays). So the modules that
  carry frames import none of the file system (`node:fs`, `fs`, their promises), the store
  (`@sheavly/core/store`, `@sheavly/storage`), the channel writers and the views registry
  (`@sheavly/runtime/nodes`, `@sheavly/runtime/views`), the attachments (`@sheavly/core/attachment`,
  `attachments.helper`, `upload.helper`), the workspace's files (`@sheavly/workspace`) or the host's
  `conversations/` and `subscriptions/` folders, whether by `import`, `import()`, `require()` or a
  re-export, and name no member that reaches one (`viewsChannel`, `treeChannel`, `usageChannel`,
  `nodeChannels`, `conversationChannels`, `keepHistory`, `attachments`, `attachmentStore`, `store`,
  `writeFile`, `appendFile`, `createWriteStream`, `mkdir`, `readFile`, `readdir` and their sync
  forms; not `open`, which the live sink's own `open(stream)` is): read, called, computed (`x['store']`), destructured or called bare after an alias.
  `no-live-frames-in-storage.test.js` pins what it accepts and refuses and the files it is on for.
  **What it cannot see:** a frame stored through an object a module is handed under another name
  (a `sink` that writes, as the app supplies it); a module of the live path that is not under a
  `live/` folder (the host's `followLiveFrames` helper and the backend's route and sink); a member
  named otherwise; `Reflect.get` and a template-literal key; a file that is added outside these two
  folders. The executable guard is `apps/backend/src/api/__tests__/live-frames-guardrail.test.ts`:
  with a real backend and real files, it scans every file a conversation wrote and every answer of
  the stored and replay routes for the bytes of a frame, and fails a change that stores one however
  it did it.
- **Browser navigation** (`harness/no-browser-navigation-outside-driver`, all of
  `extensions/browser/src` except tests and fakes): the browser extension drives a real browser on
  pages nobody trusts, so every address a page is sent to and every request it makes is put to the
  URL policy and the approval gate in the driver files, which are the one `files:` exception
  (`src/driver/playwright-*.service.ts` and `playwright-*.types.ts`, named by role, in
  extensions/browser/eslint.config.js). Refused elsewhere: an import of `playwright` or
  `playwright-core` (also `export … from`, `import()` and `require`); the calls only Playwright has
  (`newPage`, `newContext` (so `request.newContext` too), `route`, `unroute`, `routeWebSocket`,
  `routeFromHAR`, `setContent`, `launchPersistentContext`, `connectOverCDP`, `addInitScript`,
  `goBack`, `goForward`, `reload`, `waitForURL`, `setExtraHTTPHeaders`, `setViewportSize`, `newCDPSession` (a
  channel straight to the browser, which can send input and emulate a device), and the page-to-host
  bridges `exposeFunction` and `exposeBinding`);
  `chromium|firefox|webkit` `.launch`, `.launchServer`, `.connect`, `.connectOverCDP` and
  `.launchPersistentContext`; the request client of a page or a context (`x.request.get`, `.post`,
  `.put`, `.patch`, `.delete`, `.head`, `.fetch`, `.storageState`: anything with a member named
  `request` and one of those methods, so a map or cache of that name takes another name here);
  `goto` with anything but an object first (the port's `goto({ url, signal })` takes one,
  Playwright's takes the address); `evaluate`, `evaluateHandle`, `$eval` and `$$eval` whose function
  or text names `location`, `history.` or `window.open`; and `window.open`. The port's own names
  (`openPage`, `goto({ … })`, `driver.launch`) share none of this vocabulary, so ordinary code
  passes. `no-browser-navigation-outside-driver.test.js` pins what it accepts and refuses and where
  the config applies it; `extensions/browser/src/driver/__tests__/one-door.test.ts` is the
  executable check of the import, and `navigation-guardrail.real.test.ts` of the behaviour (a real
  Chrome and a counting server). What it cannot see: a method called through an alias (`const f =
page.exposeFunction; f(…)`, a destructured `goBack`), a Playwright object reached under another
  name for a method the list lacks, a script a string builds from pieces, `goto` with a variable
  that holds an object, a call through `Reflect` or an index, and another workspace that imports
  Playwright (the rule is enabled in this one only; the dependency check and review cover that).
- **Worker threads** (`harness/no-direct-worker`, every workspace's source except tests): hostile
  bytes are parsed in a worker thread of the process's ONE `WorkerPool` (`@sheavly/worker-pool`),
  whose bound on workers is global only if every format runs on it, and whose deadline, heap
  limits, abort, queue, close and result cache keep a hostile file from costing the server. So no
  `import { Worker } from 'node:worker_threads'` and no `new Worker(…)` / `new x.Worker(…)`.
  Also refused: a renamed destructure (`const { Worker: W } = require('worker_threads')` or
  `await import('worker_threads')`), `require('worker_threads').Worker`, and any
  `process.getBuiltinModule('worker_threads')` (with or without `node:`). A local `class Worker {}`
  stays allowed. A worker's own entry file imports `parentPort`, `workerData` and `isMainThread` only. The pool's
  service (`packages/worker-pool/src/worker-pool/worker-pool.service.ts`) is the one `files:`
  exception, in that package's eslint.config.js. `no-direct-worker.test.js` pins what the rule
  accepts and refuses and where the config applies it. Out of scope, left to review: a worker made
  another way (`child_process.fork` is a process, not a thread), a `Worker` renamed from a variable
  that holds the module (`const W = threads.Worker; new W()`, which needs scope tracking a
  selector lacks; the `getBuiltinModule` form of it is caught at the acquisition), and
  that a format uses the pool for its jobs correctly (a job with a deadline, limits and a check of
  what the worker posts).
- **Lines of text** (`harness/no-multiline-regex`, every workspace's source except tests): no
  regex with the `m` flag or the `(?m:…)` modifier, and no `RegExp(…, 'm')` (also as a member,
  `globalThis.RegExp`) whose flags are written out as a string or a template literal. `^`, `$` and
  `.` of a multiline regex also break at U+2028 and U+2029, which `JSON.stringify` leaves
  unescaped inside a string, so a value was cut short (an SSE frame's data was, and the approval
  stream was lost with it) and a label inside a value could pass for a line of its own. A line
  starts where nothing but `\r` or `\n` comes before, `(?<![^\r\n])`, and ends before one,
  `(?![^\r\n])`; its text is `[^\r\n]*`; or split on `\n` alone, as `fieldOf` does in
  `packages/client/src/client/sse.helper.ts`. Left to review: flags held in a variable, a
  pattern without the flag that uses `.` or `$` on text with separators in it, and plain-JS files
  outside `src/**/*.ts` (scripts, the hooks and this package's own utils still use the flag).
  `no-multiline-regex.test.js` pins what it allows and refuses, and where the config applies it.
- **Keys** (`harness/no-credentials-file` and `harness/no-key-holder-import`, every file,
  tests included): the credentials file holds every model's key, so only `CredentialStore`
  (`@sheavly/storage`) reads it, and only the backend app uses what hands keys out. No other code
  names `credentials.json` (in any case, with either separator, in a string or a template), and
  none imports `@sheavly/storage/credential-store/*` or `@sheavly/storage/profile-registry/*`: an
  open profile of the registry reads and sets keys, so it is the same door. The store refuses a
  file others can read, never puts a key in an error and queues writes; code that opens the file
  itself does none of that.
  The exceptions are `files:` overrides, each in the workspace's `eslint.config.js` with its
  reason: the credential store's own folder may name the file, and the backend app's one module
  that holds keys may import the store (the override goes in with the module that first needs
  it). `workspace-coverage.test.js` reads every source file's resolved config and fails an
  override that turns a rule off outside those places (the credential store's folder for the
  file name, `apps/backend` for the import), and fails one that covers a whole workspace, so
  widening an exception means editing that test, where review sees it.
- **Stored data** (`harness/no-stored-data-access`, the source of `apps/*` and `extensions/*`
  except the backend; tests and fakes are exempt, and `packages/*` is not covered: the workspace
  package reads storage on purpose): a front end reads no stored data, it asks the backend through
  the API (`@sheavly/client`). Imports are denied by default: any module of `@sheavly/storage` is
  refused (static, type-only, `export … from`, `export *`, `import('…')` with a literal or a
  template literal; a template with an expression after the package prefix is reported, one that
  starts with an expression cannot be known and passes), so a module added to storage is refused
  with no edit here. The rule denies every module except the finder, `@sheavly/storage/server-finder/*`
  (and the server's own modules `discovery-file`, `server-lock` and `server-runtime`, which
  `harness/server-through-finder` reads in every import form). The key holders
  (`credential-store`, `profile-registry`) are denied here too, because
  `harness/no-key-holder-import` reads only import declarations and `import()`: the other rules
  may report the same import as well. Names are refused too: the home
  variable (in a string, a template piece, `process.env.<name>`, `env['<name>']` or a key) and a
  stored file's name (`index.json`, `history.jsonl`, `stream.jsonl`) as a whole string or the last
  segment of a path, in any case; a sentence that only mentions a name, or another `.json` file,
  passes. The backend is exempt through its manifest, `sheavly.storedData: "owner"` in
  `apps/backend/package.json` (`npm pkg set sheavly.storedData=owner -w apps/backend`): the rule
  is not enabled for a workspace with it, so no whole-workspace `files:` override exists. The
  other exceptions are `files:` overrides with a reason in the app's own `eslint.config.js`:
  `apps/terminal` replay (`src/replay/**`, reads a conversation's files with no server) and
  workbook (`src/workbook/**`, a developer tool with its own recorded runs); `apps/sheavly`
  `doctor` (reports on a home when no server runs), `service` (writes the service's own file in
  the home and puts the home into the unit), `apps/sheavly/src/serve/serve.constants.ts` (the help text
  names the home variable) and `apps/sheavly/src/chat/find-server.helper.ts` (the finder needs the
  home path). `workspace-coverage.test.js` fails an override outside that list, and a listed
  exception that no longer exists or no longer has its override. The names covered are the home
  variable and the stored files' names `index.json`, `history.jsonl` and `stream.jsonl` only;
  other stored files' names and the home's folder names are not detected. A file in a `testing/`
  or `__tests__/` folder is exempt by the repo's test-file convention. What the rule does not
  catch is left to review: `require` and `createRequire`, `import x = require()`,
  `import.meta.resolve`, an import whose specifier is a variable (or a `+` chain), a relative path
  into the storage package's files, `node_modules/@sheavly/storage/...`, indirect access through
  another package (an app that imports `@sheavly/workspace`, which uses storage), a stored file
  name built from pieces, and another repository's front end.
- **Discovery path** (`harness/no-discovery-path`, source files; tests plant and read the file by
  name and are exempt): no string or template piece containing the runtime-directory environment
  variable's name or the discovery file's name (`process.env.<name>`, `env['<name>']`,
  `path.join(dir, '<file>')`, a template, an object value), whole or inside a longer string, so a
  derived name such as a temp file also fails. Where the server holds its lock and publishes its
  discovery file is resolved once: `serverRuntimeDirectory`
  (`@sheavly/storage/server-runtime/server-runtime.helper`) is the only reader of the variable,
  `@sheavly/storage/discovery-file/*` the only code that names the file, and `DISCOVERY_FILE_NAME`
  (`@sheavly/protocol/discovery/discovery.constants`) holds the name. A second resolver finds
  another folder and talks to no server, or the wrong one. The exceptions are `files:` overrides
  in `packages/storage/eslint.config.js` (`src/server-runtime/**`, `src/discovery-file/**`, and the
  finder's fakes, `src/server-finder/testing/**`) and
  `packages/protocol/eslint.config.js` (`src/discovery/**`); `workspace-coverage.test.js` fails an
  override that turns the rule off anywhere else, and `no-discovery-path.test.js` pins where it is
  on and off. It cannot see a name split across pieces or held in a variable.
- **Through the finder** (`harness/server-through-finder`, source files; tests and fakes plant
  and read the file on purpose and are exempt): every workspace but the server
  (`SERVER_WORKSPACES` in `src/server-modules.js`, today the backend, which writes the file and
  holds the lock) and storage itself reaches the running server only through `findRunningServer`
  (`server-finder/`) with `verifyServer`, which reads the file through the safe reader, asks the
  lock and hands on the token only after the server proved it holds it. So its source may not
  import `@sheavly/storage/discovery-file/*`, `server-lock/*` or `server-runtime/*`
  (`SERVER_INTERNAL_MODULES`, the list `connectBackendConfinement` reads too): statically, as a
  re-export, or dynamically with a specifier that starts with one of those paths (a string, a
  template whose first piece does, or a `+` chain that starts with one); a type-only import is
  allowed. And it calls `findRunningServer`, imported statically (by name, renamed, by a string
  name or through `* as`), only directly, plain or optional, with exactly one
  `verify: verifyServer` (imported from `@sheavly/client/client/verify.helper`) written in the
  call's object. Another function, a wrapper, a local `verifyServer`, a spread, a computed key, a
  second `verify` or options built elsewhere are refused, and so is the finder anywhere but
  called: stored, passed on, re-exported (`export { findRunningServer } from`, `export *`),
  called through `.call`, `.apply` or `.bind`, reached through a computed key of its namespace,
  or imported with `import()`. A type of it (`typeof findRunningServer`) is allowed.
  `server-through-finder.test.js` covers each form, a front end with storage only, the server,
  storage, and tests; `workspace-coverage.test.js` fails a `files:` override that turns it off. It cannot see `createRequire(…)(…)` or a specifier whose start is
  computed ([#456](https://github.com/Sheavly/harness/issues/456)), and the terminal's
  `connectBackend` folder is held to more, the finder included, by the block below.
- **The terminal's replay reads what a conversation stored and nothing else**
  (`replayConfinement`, a config block the terminal app spreads into its config, not a `harness/*`
  rule): the files of `apps/terminal/src/replay/` (any folder of it) and `replay.ts` (tests and
  fakes, in any folder of replay, excepted) may not import a built-in that reaches the network or
  starts a process, thread or script (`net`, `http`, `child_process`, `worker_threads`, `vm`,
  `module` and the like), `undici`, the client, providers, loop or host packages or the terminal's
  own `client/` folder, call `fetch` or another network global (also through `globalThis`), use
  `require` or `import()`, or read a stored line the wrong way. A channel's line
  is read with `storedChannelEntrySchema` (`@sheavly/storage`), the one parser of a line of a
  channel file, never with `channelLogSchema` or `channelBoundarySchema`
  (`@sheavly/protocol/channel/channel.validator`): the first checks a whole log, an array a
  channel of hundreds of megabytes cannot be held as, the second only the boundary entries. The
  typed entry schemas (`channelEntrySchema`, `treeChannelEntrySchema`, `usageChannelEntrySchema`)
  stay allowed, as the step after it that gives an entry its type, and the terminal's
  `transcript/` folder, which the live client and replay share, is allowed too: it is the pure
  rule from entries to items, with no client code in it at run time. A raw `JSON.parse` of a
  channel file cannot be told from another `JSON.parse` (the index), so it stays with review.
  `replay-confinement.test.js` pins each refused form, what replay may import, that every replay
  source is covered, and that its tests and fakes and the rest of the app are not. A stored channel
  read elsewhere in the terminal is not held to these rules; it stays with review. The old stream
  is not read in the terminal at all: `stream-confinement` lists no terminal file.
- **The terminal's own backend** (`connectBackendConfinement`, a config block the terminal app
  spreads into its config, not a `harness/*` rule: it is `no-restricted-imports` and a
  `no-restricted-syntax` selector for `import('…')`, each with a message, as `replayConfinement`
  is): the files of `apps/terminal/src/client/` (tests and fakes excepted),
  which hold `connectBackend`, may not import `@sheavly/storage/discovery-file/*`,
  `@sheavly/storage/server-lock/*`, `@sheavly/storage/server-runtime/*` or
  `@sheavly/storage/server-finder/*`. A development terminal starts a backend of its own and must
  never attach to a stable server, so the code that starts it cannot read where one is published,
  take its lock or use the finder that reads and verifies it. The restriction is narrow: the
  `sheavly` command finds a server elsewhere. `connect-backend-confinement.test.js` lints the real terminal
  config and pins that the import, static or a dynamic `import('…')` of a string literal or of a
  template literal without expressions, is reported in `apps/terminal/src/client/backend.helper.ts`
  and not in other terminal files. It does not see `createRequire`, a raw `net.connect` to the
  socket path, a path held in a variable, a template literal with expressions, a relative path
  through `node_modules`, or a file outside the folder that `src/client/` code is made to call;
  those stay with review.
- **The terminal's views through the views feed** (`harness/no-views-watch-import`, enabled by
  `viewsFeedConfinement`, two config blocks the terminal app spreads into its config): every file of
  `apps/terminal/src/`, tests and fakes included, may not import the client's views watch
  (`@sheavly/client/views/watch-views.helper`, or any path that ends in `watch-views.helper` with
  no extension or a `.js`, `.ts`, `.mjs`, `.mts`, `.cjs` or `.cts` one) but
  `apps/terminal/src/client/conversation.service.ts`, the one file that makes
  `RemoteConversation.watchViews`; the views feed (`views-feed.helper.ts`) takes the watch as a
  parameter and is refused like the rest. It is the convention `packages/client/docs/design.md`
  states ("a UI draws `runtime.views()` and never the `onFrame` payload") as a rule: a screen shows
  views through the UI runtime, which validates what the client delivers, degrades what the
  terminal cannot draw and names each view's owner, so a chat, TUI, follow or react-screen file that
  took the watch itself would bypass all three. A static import, a type import, an import under
  another name, a namespace or default import, a re-export (`export { … } from` and
  `export * from`, so a barrel in the client folder that re-exports the helper is refused),
  `import('…')` and `require('…')` of a string literal, and `import(…)` or `require(…)` of a
  template literal whose text ends in the module's name (`` `${base}/watch-views.helper` ``) are
  refused. It is a `harness/*` rule and not a `no-restricted-imports` block because the chat
  and TUI folders, the client and replay already set that rule for themselves, and a later block
  replaces an earlier one's options for the same rule. The client's other views modules
  (`views.types`, whose `ViewsFrameEvent` the feed and the screens name) are not restricted.
  `transcript-feed-confinement.test.js` lints the real terminal config and pins the refusal in
  every folder (chat, TUI, react-screen, follow, views, render, workbook, replay, client, the
  views feed included) and the allowance in the conversation; `views-feed-syntax.test.js` has the
  selector's cases. Not covered, and left to review: a watch reached through a barrel that sits
  outside `apps/terminal/src/` or has another name for the module, a path built at run time from
  parts that do not end in the module's name (`import(base + name)`), `createRequire`,
  `process.getBuiltinModule`, and code that takes `ViewsState` from the client another way.
- **The launcher's systemd programs** (`systemdConfinement`, two config blocks the `sheavly`
  app spreads into its config, not a `harness/*` rule: `no-restricted-imports` and
  `no-restricted-syntax` selectors for `import('…')`, with a message each): `sheavly service` runs
  `systemctl`, `loginctl` and `journalctl` only through `SystemTools`, by name with an argument
  array, in `apps/sheavly/src/service/system.helper.ts`. So the files of `src/service/` (tests
  and fakes included) may not import `node:child_process`, and no file of the app but
  `apps/sheavly/src/cli.ts`
  may import `system.helper`, which makes the real tools: a command takes `SystemTools` as a
  dependency and a test passes the fake, so a test cannot get the real tools by importing them.
  It is not a guarantee that no test runs `systemctl`: a process test that starts the real command
  line still reaches the real systemd for a service action that gets as far as asking it (today
  `service.processes.test.ts` runs only refusals, before systemd is asked, and that stays with
  review), and a test outside `src/service/` may start a program of its own. The two blocks do not overlap, because a
  rule set twice for one file keeps only the later options, and the process rule stops at
  `src/service/`: other launcher code (a test that starts the command line itself) may start a
  process. `systemd-confinement.test.js` lints the real launcher config and pins both imports,
  static or a dynamic `import('…')` of a string literal or of a template literal without
  expressions, in the service folder, in the rest of the app and in `cli.ts` and the wrapper. It
  does not see `createRequire`, `process.getBuiltinModule`, a specifier in a variable or a
  template literal with expressions, `node:worker_threads`, `@sheavly/process`, `child_process`
  reached through another module, a file outside the globs (`.mts`, `.cts`, `.jsx`), or a program
  started by the shell tool of the harness itself; those stay with review.
- **The launcher's connection command** (`connectionConfinement`, one config block the `sheavly`
  app spreads after `systemdConfinement`, not a `harness/*` rule: `no-restricted-imports`,
  `no-restricted-globals` and `no-restricted-properties`, with a message each):
  `sheavly connection` prints the token of a server it did not start, so the files of
  `apps/sheavly/src/connection/` (tests and fakes excepted) may not import the backend or the
  terminal (it starts no server and no chat), the client, `undici` or a network or process
  built-in (it contacts no server itself: the finder and the handshake are in the lookup that
  `cli.ts` passes in), use the globals `fetch`, `WebSocket`, `XMLHttpRequest` or `EventSource`,
  or write with `console`, `process.stdout` or `process.stderr` (it writes only through the
  `streams` it is given), and may not import `process`, `console`, `module`, `vm`,
  `inspector` or `@sheavly/process`, nor call `process.getBuiltinModule`, which would write or
  load around those. The block repeats the real-tools restriction of `systemdConfinement`
  for its folder, because a rule set twice for one file keeps only the later options; the other
  rule that block sets, a dynamic `import('…')` of the real tools, still applies there.
  `connection-confinement.test.js` lints the real launcher config and pins each of these in that
  folder, in its tests, and in the rest of the app, where they stay allowed. It does not see
  `createRequire`, a dynamic `import('…')` of anything but the real tools, `globalThis.fetch`,
  `node:fs` writing to descriptor 1, a stream's `err` being given the token, or the token being
  put in a thrown message: that the token goes only to `streams.out` in one line, and into no
  message, is held by `connection.processes.test.ts` and review, and the lint covers only the
  slice of it that is `console`, `process` and the streams. Nor does it pin that `cli.ts` passes
  the right lookup (`findVerifiedServer`); the process tests, which run the real command, do.
- **The launcher's server start** (`serverStartConfinement`, three config blocks the `sheavly` app
  spreads after `systemdConfinement` and before `connectionConfinement`, not a `harness/*` rule:
  `no-restricted-imports` and `no-restricted-syntax` with a message): `sheavly setup` may run on a
  short-lived server of its own when none is running, started by `startEmbeddedServer` of
  `@sheavly/backend/run-server/embedded-server.helper` (an entry `LAUNCHER_ENTRIES` lists). Only
  `apps/sheavly/src/cli.ts` imports that module and hands it to `setup`: `chat`, `connection`,
  `doctor`, `service` and every other file of the app (tests and fakes excepted, which may start a
  real one on purpose) are refused an import, a re-export or a dynamic `import('…')` of it, written
  as a string literal or a template literal without expressions. `runServer`, which `serve` uses,
  stays importable as before: this confines the embedded server, not every way to start one. The
  web UI's gateway listens in this process too, so the same blocks refuse every import of
  `@sheavly/web-ui` (the package name, any subpath, a relative path to its gateway helpers) but
  `@sheavly/web-ui/gateway/gateway.types`, which starts nothing and lets a command name what it is
  handed: only `apps/sheavly/src/cli.ts` imports the gateway and the folder of the built page, and passes them
  to `sheavly web`; `connectionConfinement` refuses it too, with its own list. The
  blocks mirror the systemd ones (the service folder, the rest of the app, and the wrapper
  `apps/sheavly/src/service/system.helper.ts`, which the systemd blocks leave alone because it
  starts the real programs), and repeat what those refuse (a process in the service folder, the real systemd tools
  everywhere, and the dynamic imports of both), for both rules, because a rule set twice for one
  file keeps only the later options. `connectionConfinement` comes after them, so its own, stricter
  list wins in its folder. `server-start-confinement.test.js` lints the real launcher config and
  pins the refusal in each command, in the service folder and in the wrapper, the exceptions, and
  what the systemd blocks refused before. It does not see `createRequire`, `import.meta.resolve`,
  a specifier held in a variable or built by concatenation, which stay with review: only a
  pull request that means to get round it would write one, and `apps/sheavly/src/cli.ts` itself
  is allowed the imports it guards.
- **File writes** (`harness/no-direct-file-writes`, source files; tests and fakes write fixtures
  into temp folders and are exempt): no import of a function that creates, changes, moves or
  deletes a file or folder from `node:fs` or `node:fs/promises` (`writeFile`, `appendFile`,
  `rename`, `rm`, `mkdir`, `cp`, `createWriteStream`, `chmod`, `open`, and the rest, sync forms
  included), and no whole-module import (`import fs`, `import * as fs`, `import('node:fs')`) that
  would hide which are used: read functions are imported by name. The user's data is written
  through `@sheavly/storage` (`writeJsonFile`, `appendJsonLine`, `DocumentFile`, a store): atomic
  and private, retried on Windows, one change at a time, and the path checked. A hand-rolled copy
  of that is how the trust store ended up with a temp name two writes could share. The exceptions
  are `files:` overrides in the workspace's `eslint.config.js`, each with its reason: the storage
  primitives themselves, the agent's file helper (`file-effects.helper.ts`: `Workspace` confines
  every path it touches), the backend's model-call debug log, and the terminal's developer tooling
  (the workbook's recorder, run store and check runner, and the demo's SSE log). `workspace-coverage.test.js` lists those files and fails
  an override for any other, or for a whole workspace.

- **Guarded change paths** (`harness/guard-env-write`, every coding source file except tests and
  the resolver helper): `resolveWritable` and `resolveDeletable`
  (`@sheavly/coding/files/files.helper`) are the only way to resolve a path for a write or a
  delete, because they refuse `.env` files and `.git` on the requested path and again on the real
  one a symlink resolves to. The effects that change a file (`writeText`, `createParentFolder`,
  `removeFile`) take the path their own resolver returned: `resolveWritable` for a write,
  `resolveDeletable` for a delete, since `resolveWritable` follows a symlink and would remove its
  target. The rule has accept and reject cases in
  `packages/eslint-config/src/__tests__/guard-env-write.test.js`.

- **No terminal I/O** (`harness/no-terminal-io`, `src/` files of packages; tests and apps are
  exempt, an app being read from where the workspace is): no `node:readline` or `node:tty` import
  (static or dynamic) and no `process.stdin`, `stdout` or `stderr`, as a member
  (`process.stdout`), a named import (`import { stdout } from 'node:process'`) or a destructuring
  (`const { stdout } = process`). It cannot see `globalThis.process.stdout`, `process['stdout']` or
  `const p = process; p.stdout`; review carries those. The harness emits typed events and a UI
  renders them; a package that formats output takes a write function from its app. A child
  process's own `stdout` is data and passes.
- **One clock** (`harness/no-direct-clock`, every file, tests included): no `Date.now()`,
  `new Date()`, `Date.UTC`/`Date.parse`, `toISOString`-style calls or `z.iso.*`. The current time is
  `now()` (`@sheavly/core/clock/clock.helper`), dates are Luxon's, and a time is epoch
  milliseconds (`timestampSchema`) everywhere it is stored or sent. To time a duration use
  `performance.now()`.
- **No handwritten notice** (`harness/no-handwritten-notice`, every file except tests, which
  assert on the envelope text): a string or template
  piece holding `harness-notice`, `<harness` or `</harness` fails, because the envelope is written
  only by `formatHarnessNotice` (`@sheavly/core/notice/notice.utils`), which frames the text as
  harness data and escapes what is inserted. It cannot see a tag split inside a word or built from
  a variable, so the formatter's escaping and its tests carry the rest.
- **Chat state** (`harness/no-adhoc-chat-state`, `.cursor/hooks` except `chat-state.utils.mjs` and
  the tests, enabled in the root `eslint.config.js`): a string or template piece holding
  `SHEAVLY_HOOK_STATE_DIR` or `sheavly-harness`, whole or inside a longer path, or the first name as
  an identifier, fails, because the hooks' per-chat state is located, validated, locked and
  expired in `chat-state.utils.mjs` alone. It cannot see a name split across pieces or a variable,
  and it does not check that a hook uses `changeChatState` for a read-modify-write of one field or
  that it asks `isTestOrFake` rather than writing its own test-path regex: those are review.
- **File-tool guards** (coding source; each is checked structurally, and what it cannot see is
  left to review and the tests named in its file header):
  - `harness/guard-env-read`: a `resolveRead(requested)` call has `assertNotEnvFile` on the
    requested path before it and on the path it returns after it, as statements of their own in the
    same function, since a symlink can point at a `.env` file.
  - `harness/guard-file-tool-resolve` (coding `*.tool.ts` files): a tool never touches the
    workspace's `resolveRead`, `resolveWrite` or `resolveDelete` (a call, an alias, `.call`, a
    destructured property, an import or a re-export of one); it asks the guard in
    `extensions/coding/src/files/files.helper.ts` (`resolveReadable`, `resolveWritable`, `resolveDeletable`) or
    `resolveSearchRoot`. A tool file that calls one of those guards must also call `runFileTool`
    (`extensions/coding/src/files/file-tool.helper.ts`), the shared abort and error mapping; it
    cannot see that the call wraps the right body. It cannot see a computed key that is not a literal or a resolver reached
    through a helper that is not the guard; `harness/guard-working-root` and review carry those.
  - `harness/guard-search-root`: a `runRipgrep` call has `resolveSearchRoot` earlier in the same
    function, as a statement of its own, because ripgrep applies its `.env` and `.git` excludes to
    what it walks and never to a root path it is given.
  - `harness/guard-working-root`: a `resolveRead`, `resolveWrite` or `resolveDelete` call takes a
    path that went through `anchorToRoot`, so a relative path starts from the working root; it also
    rejects `cwd: workspace.root` and a literal `root: undefined`. It cannot see
    `this.workspace.root`, a `cwd` copied into a variable first, a spread or `root: void 0`; the
    list of what review and tests carry is in the rule's file header, and the design is in
    `extensions/coding/docs/file-tools.md`.

## Prompt extraction

Authored model instructions/templates, tool descriptions and parameter guidance belong in an
adjacent `*.prompt.ts`, not a constants file or an execution/schema file. A prompt file is
TypeScript-only and capped at 300 lines of code. It exports named related strings, fragments,
structured prompt data (for example description/parameter-guidance tables or model sections),
and pure typed rendering functions. Keep local rendering helpers there too. Import types with
`import type`; pure utilities, other prompts and configuration constants are allowed. Numeric
limits may be interpolated into text from constants imports; unrelated numeric/business values,
exported types, classes and schemas do not belong in prompt files. Execution, validation, state,
environment access, I/O and model calls remain outside.

Existing public constants may use a direct `const` alias of a named adjacent prompt import when
TypeScript proves the imported value is a single string literal. `harness/kind-contents` rejects
renderer/function aliases, general strings, non-text data, nonadjacent imports and aliases without
type information; `src/__tests__/prompt-alias.test.js` covers these paths. The authored text stays
in the internal prompt module, and the compatibility export can preserve its literal type.

`harness/prompt-location` checks text at recognized model-facing boundaries, not English keywords
or variables named “prompt”:

- the imported `defineTool` binding's description and reachable input-schema `.describe` guidance,
  including the shared tool-schema `withDescription` producer;
- instruction/base-instruction and message options passed to imported harness/agent/composition
  APIs, including `appendInstructionContext`;
- typed model request options and `Provider.stream`, typed message/history content for authored
  system/user messages, hook `addContext`/`addInstructions` and conversation `send`/`followup`;
- typed `ModelSection` titles and guidance, not arbitrary UI titles or `RuleSection` metadata;
- an extension's system-prompt sections: the `text` of each `InstructionContribution` (the
  `instructions` of a `Contributions` return, an array literal of object literals, written inline
  or built in a variable first, or any object literal typed `InstructionContribution`) and its
  `baseInstructions`. A string or template literal, a `*.constants.ts` value or a helper's literal
  result is reported; a value imported from an adjacent `*.prompt.ts` (`text: CODING_INSTRUCTIONS`)
  passes. An unrelated `{ name, text }` is not a section and is not reported
  (`src/__tests__/prompt-location-sections.test.js`, which also lints the real extensions).

Local/import aliases, workspace package/relative imports, static object properties/destructuring,
concatenation, templates, arrays/join, static map projections and ordinary return builders are
traced. Text from a `*.prompt.ts` import is extracted; caller parameters and unresolved runtime
values remain legal. Role tags, tool names, section ids and other routing metadata are not prose
sinks. Human UI/errors/status, unrelated human schema descriptions, tests/fakes (including
metadata-marked test-only workspaces) and stored Markdown prompts are exempt.

Import tracing reads only supported JavaScript/TypeScript sources inside the discovered lint root,
with metadata and source ancestry checked before reads. Symlinked source files/ancestors and escaped
source paths fail closed; unknown data-file imports stay opaque rather than being read or parsed.
Discovery does not scan unrelated type-file contents. `src/__tests__/prompt-source-confinement.test.js`
checks allowed relative/workspace imports and rejection paths with filesystem read spies. These are
lint-analysis boundaries, not changes to agent command grants or workspace/worktree access.

**Limits:** this is bounded static tracing, not a whole-program or natural-language analyzer. It
follows initializers and ordinary return expressions, not later mutation, arbitrary computed
property names, object-rest/nested parameter bindings, callback scheduling, runtime registries,
reflection, external package bodies or all branch/loop execution. Unsupported parameter bindings
remain opaque rather than crashing lint. Typed boundaries need TypeScript services and recognizable defining
contracts; untyped lookalike `send`/`stream`/hook methods are intentionally not matched. A renderer
whose output never reaches a supported sink cannot be identified just by its name. Fully dynamic
user/caller data cannot be classified as authored instructions. For instruction sections that
leaves review-only: sections produced by `.map`, spread elements (`...more`) in the array, `text`
built at runtime and a dynamically imported module. The rule also does not flag these, which are
review-only too: `Object.assign({ name }, { text: '...' })`, a section array held in a class field,
`c.baseInstructions = '...'` assigned onto a `Contributions` variable and
`{ name, get text() { return '...' } }`. Review must cover those paths;
do not suppress violations with inline disables or a baseline.

## System prompt review

`harness/system-prompt-review` checks an explained review record beside the generic
`BASE_AGENT_INSTRUCTIONS` declaration in `packages/host/src/instructions/instructions.prompt.ts`.
It compares two SHA-256 hashes: the current base prompt source inside its backticks and a
deterministic inventory of production `*.prompt.ts`, `*.tool.ts` and their sibling `*.constants.ts`
files. The base is excluded from that inventory so its review comment cannot create a circular
hash. Workspaces come from npm metadata, not a package-name list; test-only and tooling workspaces,
tests and fakes are excluded. Workspace patterns and metadata ancestry are checked before reads;
unsafe paths and symlinked manifests fail with path-only diagnostics, not JSON contents. Each lint
root is independent. These inventory checks do not change agent command grants or workspace/worktree
access permissions.
The full watched source is a conservative signal: implementation and formatting edits can require
review even when they do not change model-facing behaviour.

The record is one JSON block comment marked `@system-prompt-review`, with `version: 1`, `sourcesHash`,
`promptHash`, `decision` (`prompt-updated` or `prompt-unchanged`) and a nonempty `reason`. The rule
rejects missing, malformed, duplicate and stale records. It reads the prompt from ESLint's current
source, so an unsaved prompt edit also invalidates the record. It has no autofix: matching hashes
without an explicit decision and explanation are not an accepted review record.

When the rule reports drift:

1. Compare the watched changes with the base policy and tool descriptions. Keep tool parameters,
   limits and mechanics in their descriptions; update the system prompt only for cross-tool policy.
2. Update the prompt if needed. Otherwise choose `prompt-unchanged` and explain why the existing
   policy still applies.
3. Run `npm run lint:prompt` to obtain the current hashes, then update the record with those hashes,
   the decision and its explanation. Run the command again to verify it matches.
4. Run the affected regression checks and relevant stored-prompt evaluation. Hashes verify source
   correspondence, not that the explanation is sound or the model follows the policy.

The dedicated anchor check runs without caching in both `npm run check` and
`npm run check:affected`, outside workspace filtering. The stop hook invokes it independently for
changed prompts, tools, constants, package metadata and review tooling; its error cannot be scoped away
just because it names the host prompt rather than the changed tool. Acceptance/rejection tests
live in `src/__tests__/system-prompt-review.test.js`; gate wiring is checked in
`../../../scripts/__tests__/gate.test.mjs` and stop behaviour in
`../../../.cursor/hooks/__tests__/prompt-review.utils.test.mjs`.

**Limits:** this does not fetch or track changes to an upstream Cursor prompt, prove semantic
freshness, or inspect the complete dependency graph. Imported helpers and schemas outside the
watched files, provider transformations and runtime configuration can change behaviour without
invalidating this inventory. Saved prompt/tool sources are read from disk; only the base prompt
uses the current lint buffer. Reviewers still assess these changes and the explanation. The record is a reviewed
source snapshot, not a violation-suppression baseline: every detected drift fails.

## Service grants need a proof test

Not an ESLint rule: a test over the repo (`src/__tests__/service-grants-tests.test.js`, logic in
`src/service-grants-tests.utils.js`), run with the package's tests. The host verifies that the
grants an extension's `sheavly.json` declares for a service it provides (`services.grants`) exist,
but only the provider's own methods check them. So every `extensions/*` workspace whose manifest
declares a non-empty `services.grants` must have a `src/**/__tests__/*.test.ts` that imports
`assertServiceEnforcesGrants` from the testing kit and calls it. A named import (an alias counts),
a namespace import (`import * as kit` and `kit.assertServiceEnforcesGrants(`) and several imports
of the specifier in one file all count; a comment, an import with no call, a type-only import, a
re-export and a function of that name from another module do not. The check reads text with
regular expressions, not syntax. The import specifier
is not listed: it is the name of the workspace that holds a `service-grants.fake.ts` under its
`src/testing/` behind a `./testing/*` export, plus that subpath. When more than one workspace holds
that file the specifier is ambiguous, so the check reports one problem naming them instead of
picking the first. Extensions without service grants are asked for nothing.
The tests accept the real tree and reject synthetic workspaces with no test, with an import never
called, a call from another module and two holders of the helper.

**Limits:** it proves only that a call expression to the helper exists in a test file of the
workspace. It does not prove:

- that the call runs: a call under `describe.skip`/`it.skip`/`it.todo`, in dead code (`if (false)`)
  or in a function nothing calls still counts, and so does text in a string or template literal,
  an object method of the same file with the helper's name (`{ assertServiceEnforcesGrants() {} }`)
  and a `typeof assertServiceEnforcesGrants<...>` instantiation with no call;
- that it targets the real provider rather than a stub;
- that `calls` cover every method of the service (the helper proves each listed call refuses
  without its grant, and fails a list that omits a declared grant);
- that it is per provider or per service: it is per workspace, so one call satisfies a workspace
  that provides several services;
- that the provider does not special-case the probe consumer the helper uses.

All of these are review-only. A helper re-exported from another module and called there is not
recognised (the check wants the import of the specifier in the file that calls it), and neither is
a call through a bracketed member name of the namespace import. It is not
wired into `npm run layout`, so it runs where the package's tests run.

## The rest of the config

`eslint.config.js` is strict and type-aware (typescript-eslint `strictTypeChecked`), with
readability rules: cognitive complexity, max depth/nesting, early returns, no nested ternaries, blank
lines between steps (auto-fixed with `npm run lint:fix`).

- **Tests live in `__tests__/`** next to the code they test (`extensions/coding/src/read-file/__tests__/read-file.tool.test.ts`).
  ESLint rejects a `*.test.ts` anywhere else, and Vitest only runs `src/**/__tests__/**/*.test.ts`.
- **No inline escape hatches.** `eslint-disable` comments are rejected
  (`noInlineConfig`). An exception goes in a `files:` override in the config, with a reason.
- **No baseline.** The codebase is lint-clean, and a new rule lands with its violations fixed.
  Never suppress new code.
