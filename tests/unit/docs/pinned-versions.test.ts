import { readFileSync } from 'node:fs';
import type { Page } from 'fumadocs-core/source';
import { remark } from 'remark';
import remarkMdx from 'remark-mdx';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getLLMText } from '@/lib/llm-utils';
import { remarkPlugins } from '@/lib/mdx-remark-plugins';
import { remarkPinnedVersions, replaceVersionPlaceholders } from '@/lib/remark-pinned-versions';

const v = JSON.parse(readFileSync('scripts/versions.json', 'utf8'));
const mainnet: string = v.mainnet['avaplatform/avalanchego'];
const fuji: string = v.testnet['avaplatform/avalanchego'];

describe('the avalanchego version placeholders', () => {
  it('fills both placeholders from the pins', () => {
    expect(replaceVersionPlaceholders('avalanchego:{{avalanchego-version}} / {{avalanchego-fuji-version}}')).toBe(
      `avalanchego:${v.mainnet['avaplatform/avalanchego']} / ${v.testnet['avaplatform/avalanchego']}`,
    );
  });

  it('replaces inside code and inline code', () => {
    const tree = {
      type: 'root',
      children: [
        { type: 'code', lang: 'bash', value: 'docker run avaplatform/avalanchego:{{avalanchego-version}}' },
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'Fuji runs ' },
            { type: 'inlineCode', value: '{{avalanchego-fuji-version}}' },
          ],
        },
      ],
    };
    remarkPinnedVersions()(tree);
    expect(tree).toEqual({
      type: 'root',
      children: [
        { type: 'code', lang: 'bash', value: `docker run avaplatform/avalanchego:${mainnet}` },
        {
          type: 'paragraph',
          children: [
            { type: 'text', value: 'Fuji runs ' },
            { type: 'inlineCode', value: fuji },
          ],
        },
      ],
    });
  });

  it('the install guides hardcode no avalanchego version', () => {
    expect(readFileSync('content/docs/nodes/run-a-node/using-docker.mdx', 'utf8')).not.toMatch(
      /avaplatform\/avalanchego:v\d/,
    );
    expect(
      readFileSync('content/docs/nodes/run-a-node/using-install-script/installing-avalanche-go.mdx', 'utf8'),
    ).not.toMatch(/avalanchego-v\d|download\/v\d/);
  });
});

// Every MDX collection and the search index take their remark plugins from this list. The tests above call the plugin
// directly, so they would still pass if it left the list and the install commands shipped the placeholders.
describe('the remark plugin list', () => {
  it('fills both placeholders in code and inline code', async () => {
    const markdown = [
      '```bash',
      'docker run avaplatform/avalanchego:{{avalanchego-version}}',
      'docker run avaplatform/avalanchego:{{avalanchego-fuji-version}}',
      '```',
      '',
      'Mainnet runs `{{avalanchego-version}}` and Fuji runs `{{avalanchego-fuji-version}}`.',
    ].join('\n');
    const output = String(await remark().use(remarkMdx).use(remarkPlugins).process(markdown));
    expect(output).toContain(
      `docker run avaplatform/avalanchego:${mainnet}\ndocker run avaplatform/avalanchego:${fuji}`,
    );
    expect(output).toContain(`Mainnet runs \`${mainnet}\` and Fuji runs \`${fuji}\`.`);
    expect(output).not.toContain('{{avalanchego');
  });
});

// The pins are equal outside a Fuji release window, so only distinct pins show which one each placeholder reads.
describe('the avalanchego version placeholders with distinct pins', () => {
  afterEach(() => {
    vi.doUnmock('@/scripts/versions.json');
    vi.resetModules();
  });

  it('fill the Fuji placeholder from the testnet pin', async () => {
    vi.resetModules();
    vi.doMock('@/scripts/versions.json', () => ({
      default: {
        mainnet: { 'avaplatform/avalanchego': 'v1.16.0' },
        testnet: { 'avaplatform/avalanchego': 'v1.16.1-fuji' },
      },
    }));
    const pinned = await import('@/lib/remark-pinned-versions');
    expect(pinned.replaceVersionPlaceholders('{{avalanchego-version}} {{avalanchego-fuji-version}}')).toBe(
      'v1.16.0 v1.16.1-fuji',
    );
  });
});

// The .md route, llms-full.txt and the MCP server serve getLLMText, which reads the raw MDX that no remark plugin sees.
describe('getLLMText', () => {
  const page = (getText: () => Promise<string>, absolutePath = '') =>
    ({ url: '/docs/install', absolutePath, data: { title: 'Install', getText } }) as unknown as Page;

  it('fills the version placeholders in the raw markdown', async () => {
    const raw = '---\ntitle: Install\n---\nRun `{{avalanchego-version}}`, or `{{avalanchego-fuji-version}}` on Fuji.';
    expect(await getLLMText(page(async () => raw))).toBe(
      `# Install (/docs/install)\n\nRun \`${mainnet}\`, or \`${fuji}\` on Fuji.`,
    );
  });

  it('fills them in the page it reads from disk when the raw text fails', async () => {
    const text = await getLLMText(
      page(() => Promise.reject(new Error('no raw text')), 'content/docs/nodes/run-a-node/using-docker.mdx'),
    );
    expect(text).not.toContain('{{avalanchego');
    expect(text).toContain(`avaplatform/avalanchego:${mainnet}`);
  });
});
