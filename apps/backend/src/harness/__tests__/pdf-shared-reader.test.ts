import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { memoryTrust } from '@sheavly/coding/testing/trust.fake';
import { TrustStore } from '@sheavly/coding/trust/trust.service';
import { createPdfReader } from '@sheavly/pdf/pdf/pdf.helper';
import { buildTestPdf } from '@sheavly/pdf/testing/pdf-builder.fake';
import { scriptedProvider } from '@sheavly/testing/provider/scripted-provider.fake';
import { say } from '@sheavly/host/testing/conversations.fake';
import { createBackendHarness } from '../harness.helper.js';
import { askingPermissions } from '../../testing/permissions.fake.js';

// A served backend makes ONE reader for the process and gives it to every conversation's harness,
// so the workers that parse PDFs are at most the reader's few, not a few per conversation.
const signal = new AbortController().signal;
const readers: ReturnType<typeof createPdfReader>[] = [];
let base: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), 'pdf-shared-'));
  await mkdir(path.join(base, 'project'));
});

afterEach(async () => {
  await Promise.all(readers.splice(0).map((reader) => reader.close()));
  await rm(base, { recursive: true, force: true });
});

function harnessWith(pdfReader?: ReturnType<typeof createPdfReader>) {
  const persistence = memoryTrust({ file: path.join(base, 'trusted.json') });

  return createBackendHarness({
    pdfReader,
    env: {},
    title: 'Test',
    permissions: askingPermissions(),
    trustStore: new TrustStore({ persistence }),
    provider: scriptedProvider([say('ok')]),
    workspaceRoot: path.join(base, 'project'),
  });
}

async function textOfPdf(params: {
  harness: Awaited<ReturnType<typeof harnessWith>>;
  pages: string[];
}): Promise<string> {
  const type = params.harness.attachmentTypes.find('application/pdf');
  const bytes = new Uint8Array(buildTestPdf({ pages: params.pages }));

  return (await type?.toText?.({ bytes, mediaType: 'application/pdf', signal })) ?? '';
}

describe('the PDF reader of a backend', () => {
  it('is shared by every harness it is given to, and outlives the run of each', async () => {
    const reader = createPdfReader();
    const read = vi.spyOn(reader, 'read');

    readers.push(reader);

    const first = await harnessWith(reader);
    const second = await harnessWith(reader);

    expect(await textOfPdf({ harness: first, pages: ['from the first'] })).toContain(
      'from the first',
    );

    first.sessions.end({ id: first.mainSession.id, state: 'completed' });

    // The first run ended and did not close what it does not own: the second still reads.
    expect(await textOfPdf({ harness: second, pages: ['from the second'] })).toContain(
      'from the second',
    );
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('is made by the harness itself when none is given, so one run works alone', async () => {
    const harness = await harnessWith();

    expect(await textOfPdf({ harness, pages: ['alone'] })).toContain('alone');
    harness.sessions.end({ id: harness.mainSession.id, state: 'completed' });
  });
});
