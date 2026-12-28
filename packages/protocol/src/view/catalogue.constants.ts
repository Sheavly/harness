import { stackSchema, sectionSchema, listSchema } from './view-component.validator.js';
import {
  codeSchema,
  dividerSchema,
  imageSchema,
  kvSchema,
  linkSchema,
  logSchema,
  progressSchema,
  textSchema,
} from './view-content.validator.js';
import {
  buttonSchema,
  choiceSchema,
  confirmSchema,
  formSchema,
} from './view-interaction.validator.js';
import { mediaSchema } from './view-media.validator.js';
import { tableSchema } from './view-table.validator.js';
import type {
  CatalogueChangelogEntry,
  CatalogueComponentType,
  CatalogueEntry,
  CatalogueVersion,
} from './view.types.js';

/**
 * The catalogue's version. Before the first public release it stays 1.0 and the changelog records
 * the changes; the versioning rules apply from then on: see "Versioning" in docs/view.md.
 */
export const CATALOGUE_VERSION = { major: 1, minor: 0 } satisfies CatalogueVersion;

/**
 * The catalogue: one row per core component, each with its schema, tier, status and the version
 * it appeared in. `satisfies` makes a missing core component a compile error; the catalogue
 * test fails an entry without a schema, a status, a `since` or a `viewText` fixture.
 *
 * The core components and the extended ones that have a schema (`WIRE_EXTENDED_COMPONENT_TYPES`,
 * today `media`) are listed: the other extended names are reserved (`EXTENDED_COMPONENT_TYPES`)
 * and join this table, with their schemas and degradations, in the issues that build them. A name
 * in neither list is an unknown component.
 */
export const CATALOGUE = {
  stack: { type: 'stack', tier: 'core', status: 'stable', since: '1.0', schema: stackSchema },
  section: { type: 'section', tier: 'core', status: 'stable', since: '1.0', schema: sectionSchema },
  divider: { type: 'divider', tier: 'core', status: 'stable', since: '1.0', schema: dividerSchema },
  text: { type: 'text', tier: 'core', status: 'stable', since: '1.0', schema: textSchema },
  code: { type: 'code', tier: 'core', status: 'stable', since: '1.0', schema: codeSchema },
  list: { type: 'list', tier: 'core', status: 'stable', since: '1.0', schema: listSchema },
  table: { type: 'table', tier: 'core', status: 'stable', since: '1.0', schema: tableSchema },
  kv: { type: 'kv', tier: 'core', status: 'stable', since: '1.0', schema: kvSchema },
  progress: {
    type: 'progress',
    tier: 'core',
    status: 'stable',
    since: '1.0',
    schema: progressSchema,
  },
  link: { type: 'link', tier: 'core', status: 'stable', since: '1.0', schema: linkSchema },
  image: { type: 'image', tier: 'core', status: 'stable', since: '1.0', schema: imageSchema },
  log: { type: 'log', tier: 'core', status: 'stable', since: '1.0', schema: logSchema },
  button: { type: 'button', tier: 'core', status: 'stable', since: '1.0', schema: buttonSchema },
  form: { type: 'form', tier: 'core', status: 'stable', since: '1.0', schema: formSchema },
  choice: { type: 'choice', tier: 'core', status: 'stable', since: '1.0', schema: choiceSchema },
  confirm: { type: 'confirm', tier: 'core', status: 'stable', since: '1.0', schema: confirmSchema },
  media: {
    type: 'media',
    tier: 'extended',
    status: 'proposed',
    since: '1.0',
    schema: mediaSchema,
  },
} satisfies Record<CatalogueComponentType, CatalogueEntry>;

/**
 * Every release of the catalogue, oldest first. A change to a view schema, to a `viewText` rule,
 * to the SGR rule or to a degradation or normalisation rule needs a new entry (a minor bump for
 * additive growth): `catalogue-changelog.test.ts` fails with the new fingerprint and the steps.
 */
export const CATALOGUE_CHANGELOG = [
  {
    version: { major: 1, minor: 0 },
    fingerprint: '57eed0a7deeb8a81b8de8f6f2bad3bf12e8e8ff71ff3661642861142674ad7c5',
    summary:
      'First catalogue: the 16 core components and the proposed extended component `media` (a live frame stream bound by a `frames` source, an optional poster, and the input it forwards as a batch of at most 64 events that never holds Escape; it degrades to a section titled by its alt with the poster and a note, and its id is capped at 56),  the field and constraint language, links, actions (their JSON bounded to 32 levels) and sources, viewText, the fallback and the SGR rule; a view read from the wire keeps a component of a type it does not know as an opaque node (type, id, alt, fallback, children) that the fallback degrades, and the JSON Schema of that node excludes every core type and types its id, alt, children and fallback; the authoring-only `markdown` component is never on the wire: the host normalisation rule turns it into core components (text runs, section, list, code, table, divider, link runs), and its golden fixtures are recorded against this entry.',
  },
] satisfies CatalogueChangelogEntry[];
