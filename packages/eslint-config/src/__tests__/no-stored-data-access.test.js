import { harnessPlugin } from '../plugin.js';
import { typescriptRuleTester } from '../testing/rule-tester.fake.js';

// A front end reads no stored data: imports of `@sheavly/storage` are denied except the finder
// and the server's own modules (`server-through-finder` reads those in every form), and the home
// variable and a stored file's name are not written. The key holders are denied here on every
// form; `no-key-holder-import` may report a plain import too, but only this rule is under test. Where the rule is on and off is pinned in
// `workspace-coverage.test.js`.
const ruleTester = typescriptRuleTester({ sourceType: 'module' });

const STORAGE = '@sheavly/storage';
const FINDER = `${STORAGE}/server-finder/server-finder.helper`;
const reports = (code) => ({ code, errors: 1 });

/** An import of `module` in every form the rule reads. */
const importForms = (module) => [
  `import { x } from '${module}';`,
  `import type { X } from '${module}';`,
  `import * as all from '${module}';`,
  `export { x } from '${module}';`,
  `export * from '${module}';`,
  `void import('${module}');`,
  `void import(\`${module}\`);`,
];

const DENIED_MODULES = [
  `${STORAGE}/conversation-store/conversation-store.service`,
  `${STORAGE}/conversation-store/channel-entry.validator`,
  `${STORAGE}/config-store/config-store.service`,
  `${STORAGE}/profile-store/profile-store.service`,
  `${STORAGE}/model-store/model-store.service`,
  `${STORAGE}/permission-store/permission-store.service`,
  `${STORAGE}/settings-file/settings-files.service`,
  `${STORAGE}/document-file/document-file.service`,
  `${STORAGE}/output-store/output-store.service`,
  `${STORAGE}/home/home.helper`,
  `${STORAGE}/listing/listing.types`,
  `${STORAGE}/json-file/json-file.helper`,
  `${STORAGE}/server-log/server-log.helper`,
  `${STORAGE}/errors/storage.errors`,
  `${STORAGE}/testing/storage.fake`,
  // The key holders: `no-key-holder-import` misses exports and templates, so this rule denies all.
  `${STORAGE}/credential-store/credential-store.service`,
  `${STORAGE}/profile-registry/profile-registry.service`,
  // A module added to storage later is refused until it is allowed on purpose.
  `${STORAGE}/a-module-added-later/thing.helper`,
  // A subpath with a file extension, and the package itself.
  `${STORAGE}/home/home.helper.js`,
  STORAGE,
];

const ALLOWED_MODULES = [
  FINDER,
  `${FINDER}.js`,
  `${STORAGE}/server-finder/server-finder.utils`,
  // The server's own modules are `server-through-finder`'s, which reads every import form.
  `${STORAGE}/discovery-file/read-discovery-file.helper`,
  `${STORAGE}/server-lock/server-lock.helper`,
  `${STORAGE}/server-runtime/server-runtime.helper`,
  // Other packages, including names that start like the storage package.
  '@sheavly/client/client/client.helper',
  '@sheavly/storage-extra/home/home.helper',
  '@sheavly/storages/home/home.helper',
  '@sheavly/protocol/discovery/discovery.constants',
  'node:fs/promises',
];

ruleTester.run('no-stored-data-access', harnessPlugin.rules['no-stored-data-access'], {
  valid: [
    ...ALLOWED_MODULES.flatMap(importForms),
    // A specifier whose start is computed is review's, as in every import rule.
    'const at = "x"; void import(`${at}/home/home.helper`);',
    'const at = "x"; void import(at);',
    'const base = "x"; void import(`${base}/home/x.js`);',
    // The finder with a computed rest, and a relative path that only looks like storage.
    `void import(\`${STORAGE}/server-finder/\${x}\`);`,
    "import { x } from './storage/home.js';",
    "import { x } from '../storage/conversation-store/x.js';",
    "export { x } from '../storage/conversation-store/x.js';",
    // A sentence that mentions a name is not a path.
    "const text = 'reads index.json first';",
    "const text = 'the history.jsonl file';",
    // A file that ends in `.json` and is not a stored name.
    "const file = 'package.json';",
    "const file = 'settings.json';",
    "const file = path.join(folder, 'tsconfig.json');",
    'const file = `${dir}/settings.json`;',
    "const file = 'reindex.json';",
    "const file = 'my-stream.jsonl';",
    "const file = 'stream.jsonl.bak';",
    // Other variables.
    "const name = 'HOME';",
    'const name = process.env.WORKSPACE_ROOT;',
  ],
  invalid: [
    ...DENIED_MODULES.flatMap(importForms).map(reports),
    // A template with an expression after the package prefix reaches the same modules.
    reports(`void import(\`${STORAGE}/conversation-store/\${x}\`);`),
    reports(`void import(\`${STORAGE}/credential-store/\${x}.js\`);`),
    reports(`void import(\`${STORAGE}/conversation-\${x}\`);`),
    // The home variable, however it is read or written.
    reports("const name = 'SHEAVLY_HOME';"),
    reports("const text = 'set SHEAVLY_HOME to a folder';"),
    reports('const text = `set SHEAVLY_HOME=${home}`;'),
    reports('const home = process.env.SHEAVLY_HOME;'),
    reports("const home = env['SHEAVLY_HOME'];"),
    reports('const { SHEAVLY_HOME: home } = process.env;'),
    reports('const env = { SHEAVLY_HOME: home };'),
    // A stored file's name, whole or as the last part of a path, in any case.
    reports("const file = 'stream.jsonl';"),
    reports("const file = 'history.jsonl';"),
    reports("const file = 'index.json';"),
    reports("const file = 'Index.JSON';"),
    reports('const file = `${dir}/history.jsonl`;'),
    reports("const file = path.join(folder, 'index.json');"),
    reports("const file = dir + '/stream.jsonl';"),
    reports("const file = 'C:\\\\data\\\\stream.jsonl';"),
  ],
});
