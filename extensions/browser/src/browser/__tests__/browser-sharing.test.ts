import { describe, expect, it } from 'vitest';
import { readManifest } from '@sheavly/extension/manifest/manifest.helper';
import { activateBrowser } from '../../testing/browser-host.fake.js';

const manifest = readManifest(new URL('../../../sheavly.json', import.meta.url));
const names = (tools: readonly { name: string }[]) => tools.map((tool) => tool.name).sort();

describe('sharing the browser tools with sub-agents', () => {
  it('gives a sub-agent every browser tool while the extension is active', async () => {
    const { shared, contributions, failed } = await activateBrowser();

    expect(failed).toEqual([]);
    expect(names(shared.tools)).toEqual([...(manifest.tools ?? [])].sort());
    expect(names(contributions.tools)).toEqual(names(shared.tools));
  });

  it('gives a sub-agent the same tools the main run has, built over one fleet: one policy and one set of answers, a browser for each agent', async () => {
    const { shared, contributions } = await activateBrowser();

    expect(names(shared.tools)).toEqual(names(contributions.tools));
    expect(shared.tools.map((tool) => tool.description).sort()).toEqual(
      contributions.tools.map((tool) => tool.description).sort(),
    );
  });

  it('takes them back when the extension stops, so a sub-agent started afterwards has none', async () => {
    const { shared, host } = await activateBrowser();

    expect(shared.tools).toHaveLength(15);

    await host.deactivate();

    expect(shared.tools).toEqual([]);
  });

  it('declares the grant to share, and fails to activate without it, sharing nothing', async () => {
    const { failed, shared } = await activateBrowser({
      adjust: (browser) => ({
        ...browser,
        manifest: {
          ...browser.manifest,
          grants: (browser.manifest.grants ?? []).filter((grant) => grant !== 'sub-agent:share'),
        },
      }),
    });

    expect(manifest.grants).toContain('sub-agent:share');
    expect(failed.map((one) => one.extension)).toEqual(['browser']);
    expect(failed[0]?.cause).toMatchObject({
      name: 'ExtensionUndeclaredError',
      use: 'grant',
      undeclared: 'sub-agent:share',
    });
    expect(shared.tools).toEqual([]);
  });

  it('depends on agents and requires the sub-agents service, as the web extension does', () => {
    expect(manifest.dependsOn).toEqual(['agents']);
    expect(manifest.services?.requires).toContain('sub-agents');
  });
});
