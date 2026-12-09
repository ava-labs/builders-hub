import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { releaseSchema } from '@/lib/docs/release';
import { PINNED_DOCS, type PinnedDoc } from '@/scripts/pinned-docs.mjs';
import { addFrontmatter } from '@/utils/remote-content/parsers/pipelines.mts';
import { pinnedFileConfig, processPinnedDocs } from '@/utils/remote-content/pinned.mts';
import { fetchFileContent, leftOutExitCode } from '@/utils/remote-content/shared.mts';

const VERSIONS = {
  mainnet: { 'avaplatform/avalanchego': 'v1.15.4', 'avaplatform/icm-relayer': 'v1.8.4' },
  testnet: { 'avaplatform/avalanchego': 'v1.15.4', 'avaplatform/icm-relayer': 'v1.8.4' },
};
const RAW = 'https://raw.githubusercontent.com/ava-labs/avalanchego/v1.15.4';

let dir: string;
let cwd: string;
let warn: MockInstance;

// The sync writes the Fuji copies under content/docs-fuji in the working folder and clears that folder first, so each
// test works in its own temp folder and never touches the repo's copies.
beforeEach(() => {
  dir = mkdtempSync(path.join(tmpdir(), 'pinned-docs-'));
  cwd = process.cwd();
  process.chdir(dir);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  process.chdir(cwd);
  rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

// A pinned doc whose page goes to the temp folder.
const fixture = (name: string): PinnedDoc => ({
  product: 'avalanchego',
  section: 'APIs',
  paths: [{ path: `api/${name}/service.md` }],
  outputPath: path.join(dir, `${name}.mdx`),
  title: `${name} RPC`,
  description: `The ${name} RPC.`,
});

describe('processPinnedDocs', () => {
  it('fetches each page at its pinned tag', async () => {
    const doc = fixture('admin');
    const urls: string[] = [];
    const run = await processPinnedDocs(VERSIONS, {
      docs: [doc],
      fetchText: async (url) => {
        urls.push(url);
        return '# Admin RPC\n\nThe admin API.\n';
      },
    });
    expect(urls).toEqual([`${RAW}/api/admin/service.md`]);
    expect(readFileSync(doc.outputPath, 'utf8')).toContain(
      [
        'edit_url: https://github.com/ava-labs/avalanchego/blob/v1.15.4/api/admin/service.md',
        'release:',
        '  product: "AvalancheGo"',
        '  version: "v1.15.4"',
        '  network: "mainnet"',
        '---',
      ].join('\n'),
    );
    expect(run).toEqual({ leftOut: [], withoutEmbed: [] });
  });

  it('leaves a missing page out and keeps going', async () => {
    const [missing, found] = [fixture('admin'), fixture('health')];
    const run = await processPinnedDocs(VERSIONS, {
      docs: [missing, found],
      fetchText: async (url) => (url.includes('/admin/') ? null : '# Health RPC\n'),
    });
    const sourceUrl = `${RAW}/api/admin/service.md`;
    expect(run.leftOut).toEqual([{ outputPath: missing.outputPath, sourceUrl }]);
    expect(existsSync(missing.outputPath)).toBe(false);
    expect(existsSync(found.outputPath)).toBe(true);
    expect(warn).toHaveBeenCalledTimes(1);
    for (const part of [missing.outputPath, 'v1.15.4', sourceUrl]) expect(warn.mock.calls[0][0]).toContain(part);
  });

  it('leaves every page out when nothing fetches', async () => {
    const docs = [fixture('admin'), fixture('health'), fixture('info')];
    const failures = [
      async () => null,
      async () => {
        throw new Error('socket hang up');
      },
    ];
    for (const fetchText of failures) {
      const run = await processPinnedDocs(VERSIONS, { docs, fetchText });
      expect(run.leftOut.map((page) => page.outputPath)).toEqual(docs.map((doc) => doc.outputPath));
    }
    expect(readdirSync(dir)).toEqual([]);
  });

  it('a bad pin leaves the page out', async () => {
    const doc = fixture('admin');
    const run = await processPinnedDocs(
      { mainnet: { 'avaplatform/avalanchego': 'v1.15.4-rc.0' } },
      { docs: [doc], fetchText: async () => '# Admin RPC\n' },
    );
    expect(run.leftOut.map((page) => page.outputPath)).toEqual([doc.outputPath]);
    expect(existsSync(doc.outputPath)).toBe(false);
  });

  it('publishes a page without an embed that does not fetch', async () => {
    const doc: PinnedDoc = {
      ...fixture('c-chain'),
      section: 'Primary Network',
      paths: [{ path: 'vms/evm/imp/cchain/config.md' }],
      embeds: [{ paths: [{ path: 'vms/evm/imp/vmconfig/config.md' }] }],
    };
    const later = fixture('health');
    const page = '# C-Chain Configs\n\n## Shared Options\n\nSee the [shared options](../vmconfig/config.md).\n';
    const run = await processPinnedDocs(VERSIONS, {
      docs: [doc, later],
      fetchText: async (url) => (url.endsWith('/vmconfig/config.md') ? null : page),
    });
    expect(run).toEqual({
      leftOut: [],
      withoutEmbed: [{ outputPath: doc.outputPath, sourceUrl: `${RAW}/vms/evm/imp/vmconfig/config.md` }],
    });
    // The link still points at the file, at the pinned tag.
    expect(readFileSync(doc.outputPath, 'utf8')).toContain(
      '[shared options](https://github.com/ava-labs/avalanchego/blob/v1.15.4/vms/evm/imp/vmconfig/config.md)',
    );
    expect(existsSync(later.outputPath)).toBe(true);
  });
});

describe('the fuji copies', () => {
  const FUJI_WINDOW = { ...VERSIONS, testnet: { ...VERSIONS.testnet, 'avaplatform/avalanchego': 'v1.16.0-fuji' } };
  const FUJI_RAW = 'https://raw.githubusercontent.com/ava-labs/avalanchego/v1.16.0-fuji';
  // Copies mirror content/docs, so these pages live under content/docs in the test's temp folder.
  const MAINNET_PAGE = 'content/docs/rpcs/admin/index.mdx';
  const FUJI_COPY = 'content/docs-fuji/rpcs/admin/index.mdx';
  const doc = (): PinnedDoc => ({ ...fixture('admin'), outputPath: MAINNET_PAGE });

  // A written page's frontmatter, and its release block as the docs schema reads it.
  const frontmatterOf = (file: string) => {
    const [, frontmatter] = /^---\r?\n(.+?)\r?\n---\r?\n/s.exec(readFileSync(file, 'utf8'))!;
    return load(frontmatter) as Record<string, unknown>;
  };
  const releaseOf = (file: string) => releaseSchema.parse(frontmatterOf(file).release);
  const filesUnder = (folder: string) => (existsSync(folder) ? readdirSync(folder, { recursive: true }) : []);

  it('writes fuji copies only while the pins differ', async () => {
    const urls: string[] = [];
    const fetchText = async (url: string) => {
      urls.push(url);
      return '# Admin RPC\n\nThe admin API.\n';
    };
    expect(await processPinnedDocs(FUJI_WINDOW, { docs: [doc()], fetchText })).toEqual({ leftOut: [], withoutEmbed: [] });
    expect(urls).toEqual([`${RAW}/api/admin/service.md`, `${FUJI_RAW}/api/admin/service.md`]);
    expect(releaseOf(MAINNET_PAGE)).toEqual({
      product: 'AvalancheGo',
      version: 'v1.15.4',
      network: 'mainnet',
      other: { url: '/docs/fuji/rpcs/admin', version: 'v1.16.0-fuji' },
    });
    expect(releaseOf(FUJI_COPY)).toEqual({
      product: 'AvalancheGo',
      version: 'v1.16.0-fuji',
      network: 'fuji',
      other: { url: '/docs/rpcs/admin', version: 'v1.15.4' },
    });
    expect(readFileSync(FUJI_COPY, 'utf8')).toContain(
      'edit_url: https://github.com/ava-labs/avalanchego/blob/v1.16.0-fuji/api/admin/service.md',
    );

    // Once the pins are equal again, the copy goes and the Mainnet page no longer links to it.
    expect(await processPinnedDocs(VERSIONS, { docs: [doc()], fetchText })).toEqual({ leftOut: [], withoutEmbed: [] });
    expect(filesUnder('content/docs-fuji')).toEqual([]);
    expect(releaseOf(MAINNET_PAGE)).toEqual({ product: 'AvalancheGo', version: 'v1.15.4', network: 'mainnet' });
  });

  // While the pins differ, the note's "Mainnet and Fuji" would be false, so a page without its copy shows no release.
  it('no switch when the fuji copy fails', async () => {
    const run = await processPinnedDocs(FUJI_WINDOW, {
      docs: [doc()],
      fetchText: async (url) => (url.startsWith(FUJI_RAW) ? null : '# Admin RPC\n'),
    });
    expect(frontmatterOf(MAINNET_PAGE)).toMatchObject({ title: 'admin RPC' });
    expect(frontmatterOf(MAINNET_PAGE)).not.toHaveProperty('release');
    expect(existsSync(FUJI_COPY)).toBe(false);
    // A copy that does not fetch is left out like any page, so the nightly run reports it.
    expect(run).toEqual({
      leftOut: [{ outputPath: FUJI_COPY, sourceUrl: `${FUJI_RAW}/api/admin/service.md` }],
      withoutEmbed: [],
    });
  });

  it('no switch on a fuji copy whose mainnet page fails', async () => {
    const run = await processPinnedDocs(FUJI_WINDOW, {
      docs: [doc()],
      fetchText: async (url) => (url.startsWith(RAW) ? null : '# Admin RPC\n'),
    });
    expect(frontmatterOf(FUJI_COPY)).toMatchObject({ title: 'admin RPC' });
    expect(frontmatterOf(FUJI_COPY)).not.toHaveProperty('release');
    expect(existsSync(MAINNET_PAGE)).toBe(false);
    expect(run.leftOut).toEqual([{ outputPath: MAINNET_PAGE, sourceUrl: `${RAW}/api/admin/service.md` }]);
  });

  // The parser throws on a link it cannot resolve. Both pages fetch, but only one renders.
  it.each([
    ['fuji copy', FUJI_RAW, FUJI_COPY, MAINNET_PAGE],
    ['mainnet page', RAW, MAINNET_PAGE, FUJI_COPY],
  ])('no switch when the %s does not render', async (_, brokenRaw, broken, twin) => {
    const run = await processPinnedDocs(FUJI_WINDOW, {
      docs: [doc()],
      fetchText: async (url) => (url.startsWith(brokenRaw) ? '# Admin RPC\n\nSee [x](//a b).\n' : '# Admin RPC\n'),
    });
    expect(existsSync(broken)).toBe(false);
    expect(frontmatterOf(twin)).toMatchObject({ title: 'admin RPC' });
    expect(frontmatterOf(twin)).not.toHaveProperty('release');
    expect(run).toEqual({
      leftOut: [{ outputPath: broken, sourceUrl: `${brokenRaw}/api/admin/service.md` }],
      withoutEmbed: [],
    });
  });
});

describe('pinnedFileConfig', () => {
  it('builds the page of either network at its pin', () => {
    const cChain = PINNED_DOCS.find((doc) => doc.outputPath.endsWith('/primary-network/c-chain.mdx'))!;
    const versions = { ...VERSIONS, testnet: { 'avaplatform/avalanchego': 'v1.16.0-fuji' } };
    const raw = 'https://raw.githubusercontent.com/ava-labs/avalanchego/v1.16.0-fuji/vms/evm/imp';
    const blob = 'https://github.com/ava-labs/avalanchego/blob/v1.16.0-fuji/vms/evm/imp';
    expect(pinnedFileConfig(cChain, 'fuji', versions)).toEqual({
      sourceUrl: `${raw}/cchain/config.md`,
      outputPath: 'content/docs-fuji/nodes/chain-configs/primary-network/c-chain.mdx',
      title: cChain.title,
      description: cChain.description,
      contentUrl: `${blob}/cchain/`,
      editUrl: `${blob}/cchain/config.md`,
      release: { product: 'AvalancheGo', version: 'v1.16.0-fuji', network: 'fuji' },
      embeds: [{ sourceUrl: `${raw}/vmconfig/config.md`, contentUrl: `${blob}/vmconfig/` }],
    });
    expect(pinnedFileConfig(cChain, 'mainnet', versions)).toMatchObject({
      outputPath: cChain.outputPath,
      release: { version: 'v1.15.4', network: 'mainnet' },
    });
    const notYet = { ...cChain, paths: [{ path: 'new.md', from: 'v1.16.0' }] };
    expect(pinnedFileConfig(notYet, 'mainnet', versions)).toBeNull();
  });
});

describe('addFrontmatter', () => {
  // fumadocs-mdx reads the frontmatter with js-yaml, then checks it against the docs schema (source.config.ts).
  it('writes a release block that the docs schema reads back', () => {
    const release = {
      product: 'AvalancheGo',
      version: 'v1.16.0-fuji',
      network: 'fuji' as const,
      other: { url: '/docs/rpcs/p-chain', version: 'v1.15.4' },
    };
    const meta = { title: 'P-Chain RPC', description: 'The P-Chain RPC.', sourceBaseUrl: '', release };
    const page = addFrontmatter('Body.', meta);
    const [, frontmatter] = /^---\r?\n(.+?)\r?\n---\r?\n/s.exec(page)!;
    expect(releaseSchema.parse((load(frontmatter) as { release: unknown }).release)).toEqual(release);
  });
});

describe('leftOutExitCode', () => {
  it('exits 1 only in GitHub Actions or strict mode', () => {
    expect(leftOutExitCode(1, {})).toBe(0);
    expect(leftOutExitCode(1, { GITHUB_ACTIONS: 'true' })).toBe(1);
    expect(leftOutExitCode(1, { REMOTE_CONTENT_STRICT: '1' })).toBe(1);
    expect(leftOutExitCode(0, { GITHUB_ACTIONS: 'true' })).toBe(0);
  });
});

describe('fetchFileContent', () => {
  it('retries a 503 and never a 404', async () => {
    const waits: number[] = [];
    const wait = async (ms: number) => {
      waits.push(ms);
    };
    const busy = vi
      .fn()
      .mockResolvedValueOnce({ status: 503, data: 'Service Unavailable' })
      .mockResolvedValueOnce({ status: 200, data: 'text' });
    expect(await fetchFileContent('https://raw.githubusercontent.com/a.md', { get: busy, wait })).toBe('text');
    expect(busy).toHaveBeenCalledTimes(2);
    expect(waits).toHaveLength(1);

    const missing = vi.fn().mockResolvedValue({ status: 404, data: '404: Not Found' });
    expect(await fetchFileContent('https://raw.githubusercontent.com/b.md', { get: missing, wait })).toBeNull();
    expect(missing).toHaveBeenCalledTimes(1);
    expect(waits).toHaveLength(1);
  });
});
