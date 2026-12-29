// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setUpTestProfile } from '@sheavly/client/testing/test-profile.fake';
import { startGateway } from '../../gateway/start-gateway.helper.js';
import { startBackendProcess } from '../../testing/backend-process.fake.js';
import {
  anyPromptBoxEnabled,
  countOnScreen,
  installPageEnvironment,
  leaveEveryPage,
  mountChat,
  mountConversation,
  startPageSession,
  windowHash,
} from '../../testing/conversation-page.fake.js';
import { makePageFolder } from '../../testing/page-folder.fake.js';
import { startWebModel } from '../../testing/web-model.fake.js';

// The web UI's own page code, under jsdom, against the real backend and the real command line as
// processes (the backend's model is a fake endpoint), through a real gateway: what a person does
// in the page, and what the page then shows. Only a process boundary joins the apps.
const LONG = { timeout: 60_000 };
const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  leaveEveryPage();

  for (const undo of cleanups.splice(0).reverse()) await undo();
});

/** A real server with the fake model, a gateway in front of it, and the page's session on it. */
async function openWorld() {
  const backend = await startBackendProcess();
  const model = await startWebModel();

  cleanups.push(() => backend.stop());
  cleanups.push(() => model.close());
  await setUpTestProfile({
    backend: { url: backend.url, token: backend.token },
    definition: { model: 'fake', baseUrl: model.baseUrl },
  });

  // The page code is run here under jsdom, so the gateway needs a built page only to start.
  const page = await makePageFolder({ files: { 'index.html': '<!doctype html>' } });
  const gateway = await startGateway({
    backendUrl: backend.url,
    token: backend.token,
    clientDir: page.clientDir,
    onUnexpectedError: (error) => {
      throw error;
    },
  });

  cleanups.push(() => page.remove());
  cleanups.push(() => gateway.close());
  cleanups.push(installPageEnvironment());

  const launchCode = new URL(gateway.issueLaunchUrl()).hash.slice('#code='.length);
  const client = await startPageSession({ origin: gateway.origin, launchCode });

  windowHash('#/');

  return { client, backend };
}

const TRANSCRIPT = 'Conversation';
const DOCK = 'Waiting for your answer';

describe.skipIf(process.platform === 'win32')('a conversation held in the web UI', () => {
  it('takes a prompt, answers, asks to run a command, runs it once approved and streams its output', async () => {
    const { client, backend } = await openWorld();
    const first = mountChat({ client });

    await first.click({ role: 'button', name: 'New conversation' });
    await first.say('hello there{Enter}');
    await first.seeIn({ region: TRANSCRIPT, text: 'pong from the fake model' });
    await first.seeIn({ region: TRANSCRIPT, text: 'hello there' });
    await first.see(/Model calls: 1/);

    await first.say('please run it{Enter}');
    await first.seeIn({ region: DOCK, text: /echo 'line one'/ });
    expect(first.has({ role: 'alert', name: /.*/ })).toBe(true);

    await first.click({ role: 'button', name: 'Approve' });
    await first.waitUntilGone({ role: 'region', name: DOCK });
    await first.seeIn({ region: TRANSCRIPT, text: 'line one' });
    // The next line is a second away: the output is followed, not read once the command ended.
    // (The command's own text, in the card's input, names every line: only the output is read.)
    expect(first.textOf(TRANSCRIPT)).not.toContain('line oneline two');
    await first.seeIn({ region: TRANSCRIPT, text: /^line three$/ });
    await first.seeIn({ region: TRANSCRIPT, text: /all three lines were printed/ });

    const id = windowHash().slice('#/c/'.length);
    const seen = first.textOf(TRANSCRIPT);

    // A reload: the page is made again from nothing but its address and the session cookie.
    first.unmount();

    const reloaded = mountChat({ client });

    await reloaded.seeIn({ region: TRANSCRIPT, text: 'line three' });
    expect(reloaded.textOf(TRANSCRIPT)).toBe(seen);

    // A second tab on the same conversation, and a terminal that joins it and says something.
    const second = mountConversation({ client, id });

    await second.seeIn({ region: TRANSCRIPT, text: 'line three' });

    const printed = await backend.runCommandLine(['chat', '--resume', id, 'from the terminal']);

    expect(printed).toContain('pong from the fake model');
    await second.seeIn({ region: TRANSCRIPT, text: 'from the terminal' });
    await reloaded.seeIn({ region: TRANSCRIPT, text: 'from the terminal' });
    // Two tabs and the terminal see the same views: the same transcript, word for word.
    expect(second.textOf(TRANSCRIPT)).toBe(reloaded.textOf(TRANSCRIPT));
    // The terminal closed it on leaving: both tabs say so and take no more prompts.
    await second.see(/This conversation has ended/);
    await reloaded.see(/This conversation has ended/);
    expect(anyPromptBoxEnabled()).toBe(false);
    expect(countOnScreen('from the terminal')).toBe(2);
  }, 240_000);

  it('opens a stored conversation read-only and resumes it only when asked', async () => {
    const { client } = await openWorld();
    const { id } = await client.call('startConversation', { body: {} });

    await client.call('sendPrompt', { id, body: { text: 'remember me' } });
    await vi.waitFor(async () => {
      expect(JSON.stringify(await client.call('getMessages', { id }))).toContain(
        'pong from the fake model',
      );
    }, LONG);
    await client.send('closeConversation', { id });

    const page = mountChat({ client });

    await page.click({ role: 'link', name: /remember me|Untitled|Conversation/ });
    await page.see(/It is shown read-only here/);
    expect(page.has({ role: 'textbox', name: /.*/ })).toBe(false);

    await page.click({ role: 'button', name: 'Resume this conversation' });
    await page.seeIn({ region: TRANSCRIPT, text: 'remember me' });
    await page.seeIn({ region: TRANSCRIPT, text: 'pong from the fake model' });
    await vi.waitFor(() => {
      expect(anyPromptBoxEnabled()).toBe(true);
    }, LONG);
  }, 240_000);
});
