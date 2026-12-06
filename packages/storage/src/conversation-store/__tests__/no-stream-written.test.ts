import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONVERSATION, READER } from '@sheavly/testing/store/store-contract.fake';
import { everythingUnder, keepEverything } from '../../testing/keep-everything.fake.js';
import { firstRecord, openStore } from '../../testing/open-store.fake.js';
import { useTempFolder } from '../../testing/temp-folder.fake.js';

const temp = useTempFolder('no-stream-written-');
const open = () => openStore(temp.path());

const streamFilesUnder = async (root: string) =>
  (await everythingUnder(root)).filter((each) => path.basename(each) === 'stream.jsonl');

describe('a conversation the store keeps', () => {
  it('never has a stream.jsonl, not after a restart of the store, nor after a delete', async () => {
    const { store, conversations } = open();

    await keepEverything({ store, id: CONVERSATION });

    expect(await everythingUnder(conversations)).toEqual(
      expect.arrayContaining([
        path.join(CONVERSATION, 'index.json'),
        path.join(CONVERSATION, 'history.jsonl'),
        path.join(CONVERSATION, 'agents', `${READER}.history.jsonl`),
        path.join(CONVERSATION, 'log.jsonl'),
        path.join(CONVERSATION, 'queue.json'),
        path.join(CONVERSATION, 'shell.json'),
        path.join(CONVERSATION, 'channels'),
        path.join(CONVERSATION, 'outputs'),
        path.join(CONVERSATION, 'attachments'),
      ]),
    );
    expect(await streamFilesUnder(conversations)).toEqual([]);

    const restarted = open().store;

    await restarted.history({ id: CONVERSATION }).append([{ ...firstRecord(), seq: 1 }]);
    await restarted.logSink(CONVERSATION)({
      level: 'error',
      event: 'a.again',
      time: 2,
      service: 'x',
    });
    expect(await restarted.list()).toHaveLength(1);
    expect(await streamFilesUnder(conversations)).toEqual([]);

    const entries = [];

    for await (const each of restarted.legacyStream(CONVERSATION).read()) entries.push(each);
    expect(entries).toEqual([]);

    await restarted.delete(CONVERSATION);
    expect(await everythingUnder(conversations)).toEqual([]);
  });
});
