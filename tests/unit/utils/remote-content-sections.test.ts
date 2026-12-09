import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { listSections, processSection } from '@/utils/remote-content/sections.mts';
import type { FileConfig } from '@/utils/remote-content/shared.mts';

const page = (name: string): FileConfig => ({
  sourceUrl: `https://raw.githubusercontent.com/ava-labs/avalanchego/v1.15.4/${name}.md`,
  outputPath: `content/docs/${name}.mdx`,
  title: name,
  description: '',
  contentUrl: 'https://github.com/ava-labs/avalanchego/blob/v1.15.4/',
});

describe('listSections', () => {
  // api.github.com can refuse one listing (a rate limit); the sections around it, and the pages after them, still run.
  it('keeps the other sections when one listing fails', async () => {
    const result = await listSections([
      { name: 'ACPs', listConfigs: async () => [page('acp')] },
      {
        name: 'Releases',
        listConfigs: async () => {
          throw new Error('Unable to fetch releases from GitHub repository ava-labs/avalanchego');
        },
      },
      { name: 'ICM Releases', listConfigs: async () => [page('icm')] },
    ]);
    expect(result).toEqual({
      sections: [
        { name: 'ACPs', configs: [page('acp')] },
        { name: 'ICM Releases', configs: [page('icm')] },
      ],
      failures: [{ name: 'Releases', error: 'Unable to fetch releases from GitHub repository ava-labs/avalanchego' }],
    });
  });
});

describe('processSection', () => {
  // A destination that is no URL (`//exa mple.com/x`) makes the ACP parser throw (replaceRelativeLinks, new URL).
  it('leaves out a page that throws and still writes the next one', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'remote-section-'));
    vi.spyOn(console, 'log').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const acp = (name: string): FileConfig => ({
        sourceUrl: `https://raw.githubusercontent.com/avalanche-foundation/ACPs/main/ACPs/${name}/README.md`,
        outputPath: path.join(dir, `${name}.mdx`),
        title: name,
        description: '',
        contentUrl: `https://github.com/avalanche-foundation/ACPs/blob/main/ACPs/${name}/`,
      });
      const [odd, fine] = [acp('1-odd'), acp('2-fine')];
      const readmes: Record<string, string> = {
        [odd.sourceUrl]: '# Odd\n\nSee the [spec](//exa mple.com/x).\n',
        [fine.sourceUrl]: '# Fine\n\nSee the [spec](https://example.com/x).\n',
      };
      const missing = await processSection({ name: 'ACPs', configs: [odd, fine] }, async (url) => readmes[url] ?? null);
      expect(missing).toEqual([odd]);
      expect(existsSync(odd.outputPath)).toBe(false);
      expect(existsSync(fine.outputPath)).toBe(true);
      expect(warn).toHaveBeenCalledTimes(1);
      for (const part of [odd.outputPath, odd.sourceUrl]) expect(warn.mock.calls[0][0]).toContain(part);
    } finally {
      rmSync(dir, { recursive: true, force: true });
      vi.restoreAllMocks();
    }
  });
});
