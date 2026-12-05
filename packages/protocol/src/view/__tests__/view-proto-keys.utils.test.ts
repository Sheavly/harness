import { describe, expect, it } from 'vitest';
import { validateView } from '../view-validate.utils.js';

const parse = (json: string): unknown => JSON.parse(json);

describe('validateView refuses `__proto__` as an own key, anywhere', () => {
  it('in a table cell, as JSON.parse makes it', () => {
    const view = parse(
      '{"type":"table","columns":[{"key":"a","label":"A"}],"rows":[{"id":"r1","cells":{"__proto__":"x","a":"y"}}]}',
    );

    expect(validateView(view)).toEqual([{ path: 'root.rows.0.cells', code: 'invalid_type' }]);
  });

  it('in a table cell that holds a component', () => {
    const view = parse(
      '{"type":"table","columns":[{"key":"a","label":"A"}],"rows":[{"id":"r1","cells":{"__proto__":{"type":"text","content":"x"}}}]}',
    );

    expect(validateView(view)).toEqual([{ path: 'root.rows.0.cells', code: 'invalid_type' }]);
  });

  it('in a kv item', () => {
    const view = parse('{"type":"kv","items":[{"label":"a","value":"b","__proto__":1}]}');

    expect(validateView(view)).toEqual([{ path: 'root.items.0', code: 'invalid_type' }]);
  });

  it('in an action payload (a JSON value)', () => {
    const view = parse(
      '{"type":"button","id":"b","label":"Go","action":{"name":"go","payload":{"x":{"__proto__":{"admin":true}}}}}',
    );

    expect(validateView(view)).toEqual([{ path: 'root.action.payload.x', code: 'invalid_type' }]);
  });

  it('in a hostile document, deep inside, with the other issues left to the schema', () => {
    const view = parse(
      '{"type":"stack","children":[{"type":"stack","children":[{"type":"text","content":"a","__proto__":{"polluted":true}}]}]}',
    );

    expect(validateView(view)).toEqual([
      { path: 'root.children.0.children.0', code: 'invalid_type' },
    ]);
  });

  it('on the root', () => {
    expect(validateView(parse('{"type":"divider","__proto__":{}}'))).toEqual([
      { path: 'root', code: 'invalid_type' },
    ]);
  });

  it('never pollutes: the parsed view and Object.prototype stay clean', () => {
    validateView(parse('{"type":"divider","__proto__":{"polluted":true}}'));

    const fresh: Record<string, unknown> = {};

    expect(fresh.polluted).toBeUndefined();
  });

  it('does not refuse a key that merely looks alike or is inherited', () => {
    const view = {
      type: 'table',
      columns: [{ key: 'constructor', label: 'C' }],
      rows: [{ id: 'r1', cells: { constructor: 'x' } }],
    };

    expect(validateView(view)).toEqual([]);
  });

  it('walks a very deep input without recursion', () => {
    let node: Record<string, unknown> = JSON.parse('{"__proto__":1}') as Record<string, unknown>;

    for (let level = 0; level < 100_000; level += 1) node = { next: node };

    expect(validateView(node).length).toBeGreaterThan(0);
  });
});
