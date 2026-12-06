# Normalisation

`normaliseView(authored)` turns what an author wrote into what the wire carries, so no UI parses
anything (spec §4.6, §10.5). It is the host's pipeline, and the author's tests call the same one
(`validateView`, `renderText` and `simulate` normalise first, so a test sees the wire).

```ts
type NormaliseResult = { ok: true; view: ViewComponent } | { ok: false; issues: ViewIssue[] };
```

The input is untrusted, so a refusal is a **value** (`{ ok: false, issues }`; the views channel's
fold answers `{ ok: false, refusal }` the same way), not a throw: the function never throws on
**JSON data**, however hostile (deep, huge, `__proto__` keys). The property test runs seeded random
trees full of escapes, bidi controls, lone surrogates, huge lines, many runs, payloads around the
depth bound and `constructor` keys, and `normalise-hostile.test.ts` puts values 2,000, 20,000 and
100,000 levels deep in several places; CI runs them on its Node (24), and they were run on 24 and 26. An issue is the protocol's `{ path, code }` (`root.children.2.title`, `too_big`), at most 20,
and never holds a value. Every JSON value a view carries (an action `payload`, `values`, `data`)
is bounded to 32 levels by the protocol before any recursive parse; a `RangeError` from the wire
check is also turned into a refusal (`root`, `too_deep`) as a backstop.

**Code of the author's that throws while the input is first read is refused, not thrown**: an
object with a throwing getter, a Proxy whose trap throws, or a `toJSON` that throws makes the
first step (serializing the input to measure it) fail, and the answer is `{ ok: false, issues:
[{ path: 'root', code: 'invalid_type' }] }`, so an extension's broken data cannot throw out of
the host. The author's error is not kept: an issue holds no value.

**The author's object is read once.** That first serialization is the only read: its text is
size-checked and parsed back into the one plain copy, and every later step (the walk, the rules,
the wire check) reads the copy. A getter, Proxy or `toJSON` that answers differently on each read
(small for six reads and 100,000 levels deep on the seventh, say) cannot show one thing to a check
and another to the write: it is invoked once and its first answer is what counts. The copy is
JSON, as the wire is: a field that is `undefined` is gone and a `toJSON` is applied.

`copyAuthoredInput(authored)` is that first step on its own: `{ ok: true, copy }` (size,
serializability and `__proto__` keys checked, never throws) or `{ ok: false, issues }`. A caller
that must look inside the value before `normaliseView` runs, as the host does for the manifest's
declared uses (`@sheavly/extension`'s `context.ui`), takes the copy first and walks the copy
only.

## The pipeline

1. **Validate the authored input, before anything recurses.** Its serialized size
   (`MAX_AUTHORED_BYTES`, 1 MiB: larger than the wire's 48 KiB because normalising shrinks some
   of it; a value too deep to serialize is too big too), a refusal of `__proto__` as an own key,
   then the protocol's bounds walk (`walkView`, iterative: depth, component count, unique ids,
   known component types). The recursion that follows is therefore bounded by the walk.
2. **Run the rules**, in order, on every component, parents before their children. A rule
   replaces a component where it stands, or refuses it with issues at a path inside it.
3. **Re-check the result against the wire**: the protocol's `validateView` (size, depth, count,
   ids, the schemas), because a rule can make a tree bigger. An issue found here is reported at the
   **authored component** that produced the part it is in: a rule replaces a component in place,
   so a rewritten component has the same path before and after, and an issue inside one is
   reported at the component, never at a path inside what the rule made. Every other issue keeps
   its path. The output on success is a fresh tree parsed by the wire schema: it shares nothing
   with the input and always parses.

Paths are the protocol's: `children.<index>`, `items.<index>`, a table row by its id. (The spec
says paths use component ids where present; the protocol's walk uses indexes for children and
ids for rows, and the normaliser follows the protocol so one path means one thing.)

## The rules

`normalisationRules()` is the ordered list; the pipeline does not change when a rule is added.
`normaliseWithRules({ authored, rules })` is the same pipeline with the rules given (a test of a
rule uses it). A rule is `{ name, applies(node), rewrite(node) }` with `rewrite` returning the new
node or `{ ok: false, issues }` (a `path` inside the node, `''` for the node itself). A rule that
expands a component (#690 `markdown`, #697 `diff`) stands where the component stood; the nodes it
makes are then visited by the rules after it and by the recursion. The pipeline descends through
`stack` and `section` children and `list` items (`CONTAINER_CHILD_KEYS`): the only places an
authoring-only component can sit today. A new authoring shape also joins `AuthoredComponent`
(`authoring/`) and the bounds pre-check's known types, which is the one place besides the rule
list that changes.

### `log-lines` (the first rule, spec §6.1)

A `log` with `lines` and no `source` is rewritten:

- each raw line `{ text, tone?, at? }` goes through the protocol's `sgrToRuns`, with `maxRuns` the
  field's cap (32), in the log's `ansi` mode (`strip` when absent): `sgr` keeps the colours as
  tones, `strip` removes them. OSC, DCS, every other CSI and escape, C0 and C1 controls, bidi and
  other format characters never reach the wire; `\r` keeps what follows the last one; a line over
  4,000 characters is cut; runs past the cap are folded into the last, so the text is never lost.
- **One wire line per `\n`** (a text ending in `\n` has no empty line after it); each keeps the raw
  line's `tone` and `at`. The SGR style does not carry from one line to the next.
- `ansi` is consumed: on the wire it is for a bound `source` only.
- A line that is already runs (its `text` is an array: a wire line, which a normalised view is
  made of) has each run stripped the same way, keeping its styles, so no author puts an escape on
  the wire through runs, and a normalised view normalises to itself.
- A line that is not a line (a string, a `text` that is not text, a tone that is not one, an
  unknown key, a text over 4,000 characters) is refused with an issue at `lines.<i>` or
  `lines.<i>.<property>`; the other rules' issues are still not reported for that view, since the
  tree is not complete.
- Work is bounded: it stops after the 501st line, which the wire check then refuses as `too_big`
  at the log.
- A log with a `source` is the wire log, left as it is.

**What this does not cover:** strings in other fields (a `text`'s content, a `kv` item, a
`button`'s label, a section title) keep whatever characters they hold on the wire, ESC, OSC and
bidi controls included. Only a log is raw output. `viewText` makes every string
it prints safe, and a UI draws text, not escapes; if a rule for other fields is wanted it is one
more rule in the list.

## Determinism and the catalogue

The same input and catalogue minor give the same output. A change to a rule is meant to be a
catalogue change (spec §4.6); review keeps that, the guardrail below only shows the change of
output. `normalise/__tests__/golden/normalised-<major>.<minor>.json`
holds the output of every fixture (`testing/normalise-fixtures.fake.ts`: each escape class, the
line and run rules, wire lines, nesting and each way a refusal is reported) for the current
`CATALOGUE_VERSION`, with the fingerprint of the `CATALOGUE_CHANGELOG` entry it was recorded for.
`normalise-golden.test.ts` fails when the output of a fixture changes, when there is no file for
the current version, and when a file's version or fingerprint is not an entry of the changelog.

To change what normalisation does: change the rule, add or update the changelog entry in
`@sheavly/protocol` (before the first public release the newest entry is updated in place; after
it, a new entry and a bumped `CATALOGUE_VERSION`, which asks for a new golden file), and
re-record with `npx vitest run -u normalise-golden` from `packages/ui`.

**What that enforces, and what it does not.** It enforces two things: a changed normalised output
fails until the golden file is re-recorded (in CI `toMatchFileSnapshot` never writes, so a
mismatch fails; the diff of the file is the change), and a golden file must match a catalogue
version of the changelog and that entry's fingerprint (a catalogue change, which changes the
fingerprint, needs the golden re-recorded; a version bump needs a new file). The fingerprint is of
the protocol's view **schemas** (and `viewText` and the SGR rule), not of this package's rules, so
it does **not** tie a change that touched only the normaliser to a changelog entry: such a change
re-records under the same entry with `-u`, silently. Review is what ties it to an entry, as it is
the only guard of an entry edited in place before the first release.

## Not here

Markdown (#690) and diffs (#697), which are rules added to the list; the host's checks against
the extension's manifest (declared actions, view kinds, surfaces, `danger` only inside a
`confirm`), the fold check and the `ExtensionUiError` that carries these issues, all the host
wiring of #679, where `normaliseView` becomes the middle of the host's pipeline.
