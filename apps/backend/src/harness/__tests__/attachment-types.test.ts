import { mkdir, mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Conversations } from '@sheavly/host/conversations/conversations.service';
import { twoModelRun } from '@sheavly/host/testing/run.fake';
import { defineExtension } from '@sheavly/extension/extension/extension.utils';
import type { Extension } from '@sheavly/extension/extension/extension.types';
import {
  fakeAttachmentFitter,
  fakeAttachmentType,
} from '@sheavly/extension/testing/extension.fake';
import type { AttachmentStore } from '@sheavly/core/attachment/attachment.types';
import { AttachmentError } from '@sheavly/core/errors/attachment.errors';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { say } from '@sheavly/host/testing/conversations.fake';
import { FileConversationStore } from '@sheavly/storage/conversation-store/conversation-store.service';
import { TrustStore } from '@sheavly/coding/trust/trust.service';
import { memoryTrust } from '@sheavly/coding/testing/trust.fake';
import { until } from '@sheavly/testing/wait/until.fake';
import { AttachmentTypesError } from '../../errors/attachment-types.errors.js';
import { runAttachmentTypes } from '../attachment-types.helper.js';
import { harnessConversation } from '../conversation.helper.js';
import { createBackendHarness } from '../harness.helper.js';
import { silentLogs } from '../../testing/logs.fake.js';
import { manifestOf } from '../../testing/manifest.fake.js';
import { askingPermissions } from '../../testing/permissions.fake.js';

const PIXEL =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
const SHEET_TYPE = 'application/vnd.example.ledger';
const SHEET = Buffer.from('a tiny ledger').toString('base64');

/** An extension that adds a format neither the core nor a first-party extension knows, as a third party would. */
const sheet = (): Extension => {
  const types = [fakeAttachmentType({ name: 'ledger.document', mediaTypes: [SHEET_TYPE] })];

  return defineExtension({
    manifest: manifestOf({ name: 'ledger', attachmentTypes: types.map((type) => type.name) }),
    activate: () => ({ attachmentTypes: types }),
  });
};

/** An extension that contributes a fitter for PNG, as an image library's extension would. */
const scaler = (name: string, fitterName: string): Extension =>
  defineExtension({
    manifest: manifestOf({ name, attachmentFitters: [fitterName] }),
    activate: () => ({
      attachmentFitters: [fakeAttachmentFitter({ name: fitterName, mediaTypes: ['image/png'] })],
    }),
  });

let base: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'attachment-types-'));
  await mkdir(path.join(base, 'project'));
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

/** The backend harness over the test's folder, with `extensions` added as an embedding app does. */
function harnessWith(extensions: Extension[], attachmentStore?: AttachmentStore) {
  return createBackendHarness({
    attachmentStore,
    provider: scriptedProvider([say('ok')]),
    title: 'Test',
    workspaceRoot: path.join(base, 'project'),
    trustStore: new TrustStore({
      persistence: memoryTrust({ file: path.join(base, 'trusted.json') }),
    }),
    env: {},
    permissions: askingPermissions(),
    extensions,
  });
}

describe('the attachment types of a backend run', () => {
  it('are the core’s images and the ones its extensions contribute, built once for the harness', async () => {
    const harness = await harnessWith([sheet()]);

    expect(harness.attachmentTypes.mediaTypes()).toEqual(
      expect.arrayContaining([SHEET_TYPE, 'application/pdf', 'image/png', 'image/jpeg']),
    );
    expect(harness.attachmentTypes.find(SHEET_TYPE)?.name).toBe('ledger.document');
    expect(harness.attachmentTypes.find('application/pdf')?.name).toBe('pdf.document');
    expect(
      harness.attachmentTypes.find(
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      )?.name,
    ).toBe('spreadsheet.workbook');
    expect(harness.attachmentTypes.find('image/png')?.name).toBe('core.image');
  });

  it('are, for the first-party extensions activated together, one owner per media type and none skipped', async () => {
    // `createBackendHarness` activates every first-party extension; a media type two of them took
    // would fail it, and a type named outside its extension's namespace is refused by the host.
    const harness = await harnessWith([]);
    const owners = harness.attachmentTypes
      .mediaTypes()
      .map((mediaType) => harness.attachmentTypes.find(mediaType)?.name);

    expect(harness.skippedExtensions).toEqual([]);
    expect(new Set(owners)).toEqual(
      new Set(['core.image', 'text-files.text', 'pdf.document', 'spreadsheet.workbook']),
    );
    expect(harness.attachmentTypes.mediaTypes()).toEqual(
      expect.arrayContaining([
        'image/png',
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'text/plain',
        'text/markdown',
        'text/csv',
        'text/tab-separated-values',
        'application/json',
        'application/x-ndjson',
      ]),
    );
    expect(harness.attachmentTypes.find('text/html')).toBeUndefined();
    // Legacy binary workbooks, macro-enabled ones and OpenDocument spreadsheets are not taken.
    expect(harness.attachmentTypes.find('application/vnd.ms-excel')).toBeUndefined();
    expect(
      harness.attachmentTypes.find('application/vnd.ms-excel.sheet.macroEnabled.12'),
    ).toBeUndefined();
    expect(
      harness.attachmentTypes.find('application/vnd.oasis.opendocument.spreadsheet'),
    ).toBeUndefined();
    expect(harness.attachmentTypes.find('image/svg+xml')).toBeUndefined();
  });

  it('give a conversation’s run both, with the conversation’s own store', async () => {
    const keptIn = path.join(base, 'kept');
    const store = new FileConversationStore({ folder: keptIn, onProblem: () => undefined });
    const harnesses: Awaited<ReturnType<typeof harnessWith>>[] = [];
    const conversations = new Conversations({
      store,
      create: async ({ id, messages, storage }) => {
        const harness = await harnessWith([sheet()], storage?.attachments);

        harnesses.push(harness);

        return harnessConversation({
          harness,
          messages,
          storage,
          logger: silentLogs().conversation(id),
          run: twoModelRun(),
        });
      },
    });
    const id = await conversations.start();
    const live = conversations.get(id);

    // The run was given the harness's registry, and a store that keeps files with the conversation.
    expect(live.attachments?.types).toBe(harnesses[0]?.attachmentTypes);

    await conversations.submit({
      id,
      prompt: {
        text: 'both',
        attachments: [
          { mediaType: 'image/png', name: 'a.png', data: PIXEL },
          { mediaType: SHEET_TYPE, name: 'b.sheet', data: SHEET },
        ],
      },
    });
    await until(() => live.conversation.state === 'idle');

    const [user] = conversations.messages(id);

    expect(user?.role === 'user' ? user.attachments?.map(({ name }) => name) : []).toEqual([
      'a.png',
      'b.sheet',
    ]);
    expect(
      (await readdir(keptIn, { recursive: true })).some((each) => each.includes('attachments')),
    ).toBe(true);
    await conversations.closeAll();
  });

  it('refuse a harness that was not built on the conversation’s own store, so no reference goes unreadable', async () => {
    const store = new FileConversationStore({
      folder: path.join(base, 'kept'),
      onProblem: () => undefined,
    });
    const conversations = new Conversations({
      store,
      create: async ({ id, messages, storage }) =>
        harnessConversation({
          harness: await harnessWith([]),
          messages,
          storage,
          logger: silentLogs().conversation(id),
          run: twoModelRun(),
        }),
    });

    await expect(conversations.start()).rejects.toThrow(/conversation’s own attachment store/);
    await conversations.closeAll();
  });

  it('refuse a type nobody contributed, naming the types the run takes', async () => {
    const harness = await harnessWith([]);
    const conversations = new Conversations({
      create: async ({ messages }) =>
        harnessConversation({
          harness,
          messages,
          logger: silentLogs().server,
          run: twoModelRun(),
        }),
    });
    const id = await conversations.start();

    await expect(
      conversations.submit({
        id,
        prompt: { text: 'x', attachments: [{ mediaType: SHEET_TYPE, data: SHEET }] },
      }),
    ).rejects.toSatisfy(
      (error) =>
        error instanceof AttachmentError &&
        error.reason === 'unsupported_type' &&
        error.message.includes('image/png'),
    );
    await conversations.closeAll();
  });

  it('fail the run at startup, naming the extension, when one takes a media type the core has', async () => {
    const stops: string[] = [];
    const greedy = defineExtension({
      manifest: manifestOf({ name: 'greedy', attachmentTypes: ['greedy.images'] }),
      activate: () => ({
        attachmentTypes: [fakeAttachmentType({ name: 'greedy.images', mediaTypes: ['image/png'] })],
      }),
      deactivate: () => void stops.push('greedy stopped'),
    });

    // The extension host holds the core’s media types back first, naming the extension.
    await expect(harnessWith([greedy])).rejects.toMatchObject({
      extension: 'greedy',
      message: expect.stringContaining('image/png belongs to the image type the core') as string,
    });
    // The run never starts, so what activated is stopped.
    expect(stops).toEqual(['greedy stopped']);
  });

  it('are built by a registry that names the extension of a type it refuses, whatever let it through', () => {
    const greedy = fakeAttachmentType({ name: 'greedy.images', mediaTypes: ['image/png'] });
    const twice = fakeAttachmentType({ name: 'ledger.document', mediaTypes: [SHEET_TYPE] });

    expect(() => runAttachmentTypes([greedy])).toThrow(AttachmentTypesError);
    expect(() => runAttachmentTypes([greedy])).toThrow(
      'Extension greedy: Attachment type greedy.images: image/png is already taken by core.image',
    );
    expect(() => runAttachmentTypes([twice, { ...twice }])).toThrow(
      /Extension ledger: .*another type has the same name/,
    );
    expect(runAttachmentTypes([twice]).find(SHEET_TYPE)).toBe(twice);
  });

  it('are, beside them, the fitters its extensions contribute, built once for the harness and none by default', async () => {
    const withScaler = await harnessWith([scaler('scale', 'scale.sharp')]);
    const without = await harnessWith([]);

    expect(withScaler.attachmentFitters.find('image/png')?.name).toBe('scale.sharp');
    expect(withScaler.attachmentFitters.find('image/jpeg')).toBeUndefined();
    expect(without.attachmentFitters.find('image/png')).toBeUndefined();
  });

  it('reach every conversation’s run with the harness’s fitters, so a wrapper that drops them fails here', async () => {
    const harness = await harnessWith([scaler('scale', 'scale.sharp')]);
    const conversations = new Conversations({
      create: async ({ id, messages }) =>
        harnessConversation({
          harness,
          messages,
          logger: silentLogs().conversation(id),
          run: twoModelRun(),
        }),
    });
    const id = await conversations.start();
    const attachments = conversations.get(id).attachments;

    // `RunAttachments.fitters` is optional, so a run built without it typechecks and silently stops
    // fitting images: the conversation's run is held to carry the harness's registry itself.
    expect(attachments?.fitters).toBe(harness.attachmentFitters);
    expect(attachments?.types).toBe(harness.attachmentTypes);
    await conversations.closeAll();
  });

  it('fail the run at startup, naming both extensions, when two bring a fitter for one media type', async () => {
    await expect(
      harnessWith([scaler('scale', 'scale.sharp'), scaler('tiles', 'tiles.sharp')]),
    ).rejects.toThrow(/image\/png.*scale.*tiles/);
  });

  it('fail the run at startup, naming both extensions, when two bring one media type', async () => {
    const other = defineExtension({
      manifest: manifestOf({ name: 'other', attachmentTypes: ['other.document'] }),
      activate: () => ({
        attachmentTypes: [
          fakeAttachmentType({ name: 'other.document', mediaTypes: ['application/pdf'] }),
        ],
      }),
    });

    // `pdf` is first-party and in every run: a third party cannot take its media type.
    await expect(harnessWith([other])).rejects.toThrow(/pdf.*other|other.*pdf/);
  });
});
