import { describe, expect, it } from 'vitest';
import { KNOWN_FRAME_TYPES, isUnknownFrameType } from '../subscription.validator.js';

describe('KNOWN_FRAME_TYPES', () => {
  it('holds the types of the frames, of the tree entries and of the node entries, as the schemas name them', () => {
    for (const type of [
      'head',
      'replayed',
      'end',
      'live',
      'snapshot',
      'opened',
      'closed',
      'updated',
      'run_started',
      'event',
      'event_omitted',
      'item',
      'output',
      'node_opened',
      'node_closed',
      'server_restarted',
      'node_usage',
    ]) {
      expect(KNOWN_FRAME_TYPES.has(type), type).toBe(true);
    }
  });
});

describe('isUnknownFrameType', () => {
  it('is true for an object whose type is a string no schema names', () => {
    expect(isUnknownFrameType({ type: 'a_type_added_later', channel: 'tree' })).toBe(true);
  });

  it('is false for a known type, even when the frame is malformed: parsing says so', () => {
    expect(isUnknownFrameType({ type: 'node_closed' })).toBe(false);
    expect(isUnknownFrameType({ type: 'server_restarted' })).toBe(false);
  });

  it('is false for an extension entry type, which the schema checks', () => {
    expect(isUnknownFrameType({ type: 'ext.thing' })).toBe(false);
  });

  it('is false for what is no object with a string type', () => {
    for (const json of [null, 7, 'node_closed', ['type'], {}, { type: 7 }]) {
      expect(isUnknownFrameType(json)).toBe(false);
    }
  });
});
