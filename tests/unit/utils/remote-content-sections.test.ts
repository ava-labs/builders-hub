import { describe, expect, it } from 'vitest';
import { listSections } from '@/utils/remote-content/sections.mts';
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
