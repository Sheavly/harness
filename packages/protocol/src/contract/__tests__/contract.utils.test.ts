import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PROTOCOL_VERSION } from '../../version/protocol-version.constants.js';
import { CONTRACT_SCHEMA_FILE } from '../contract.constants.js';
import { contractJsonSchema } from '../contract.utils.js';
import { refsIn } from '../../testing/refs.fake.js';

const PACKAGE_ROOT = join(import.meta.dirname, '../../..');

describe('contractJsonSchema', () => {
  it('matches the committed JSON Schema (rerun `npm run schema -w @sheavly/protocol`)', async () => {
    const committed: unknown = JSON.parse(
      await readFile(join(PACKAGE_ROOT, CONTRACT_SCHEMA_FILE), 'utf8'),
    );

    expect(committed).toEqual(contractJsonSchema());
  });

  it('declares the protocol version, as a string, for clients that are not TypeScript', () => {
    expect(contractJsonSchema().contractVersion).toBe(PROTOCOL_VERSION);
  });

  it('names every type of the contract under $defs', () => {
    const names = Object.keys(contractJsonSchema().$defs);

    expect(names).toEqual(
      expect.arrayContaining(['AgentEvent', 'ApprovalRequest', 'ApprovalResponse']),
    );
  });

  it('describes the views channel: its entries and snapshot, under the channel name `views`, among the subscribe frames', () => {
    const { $defs } = contractJsonSchema();
    const channel = '"channel":{"type":"string","const":"views"}';

    expect(JSON.stringify($defs.SubscribeFrame)).toContain('#/$defs/ViewsChannelEntry');
    expect(JSON.stringify($defs.SubscribeFrame)).toContain('#/$defs/ViewsSnapshot');
    expect(JSON.stringify($defs.ViewsSnapshot)).toContain(channel);

    for (const type of ['opened', 'view_put', 'view_patch', 'view_removed']) {
      expect(JSON.stringify($defs.ViewsChannelEntry)).toContain(
        `"type":{"type":"string","const":"${type}"}`,
      );
    }

    expect(JSON.stringify($defs.ViewsChannelEntry)).toContain(channel);
  });

  it('names no entry of the old stream and none of its updates', () => {
    const names = Object.keys(contractJsonSchema().$defs);

    expect(
      names.filter((name) => /^(Stream|Session|Task|Approval|Queue)(Entry|Update)$/.test(name)),
    ).toEqual([]);
  });

  it('only references types it defines', () => {
    const schema = contractJsonSchema();
    const targets = refsIn(schema.$defs).map((ref) => ref.replace('#/$defs/', ''));

    expect(targets.length).toBeGreaterThan(0);
    expect(targets.filter((name) => !(name in schema.$defs))).toEqual([]);
  });

  it('leaves no per-type $schema or $id inside $defs', () => {
    for (const definition of Object.values(contractJsonSchema().$defs)) {
      expect(definition).not.toHaveProperty('$schema');
      expect(definition).not.toHaveProperty('$id');
    }
  });
});
