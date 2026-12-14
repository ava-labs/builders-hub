import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  buildDocsReport,
  docsStatus,
  fetchFile,
  gitDiff,
  renderDocsReport,
  type DocsReport,
  type Row,
} from '@/scripts/bump-docs-report.mjs';
import type { PinnedDoc, VersionPins } from '@/scripts/pinned-docs.mjs';

const AVALANCHEGO_RAW = 'https://raw.githubusercontent.com/ava-labs/avalanchego';
const AVALANCHEGO_BLOB = 'https://github.com/ava-labs/avalanchego/blob';
const RELAYER_RAW = 'https://raw.githubusercontent.com/ava-labs/icm-services';

const PINS: VersionPins = {
  mainnet: {
    'avaplatform/avalanchego': 'v1.15.4',
    'avaplatform/subnet-evm': 'v1.15.4',
    'avaplatform/icm-relayer': 'v1.8.4',
  },
  testnet: {
    'avaplatform/avalanchego': 'v1.15.4',
    'avaplatform/subnet-evm': 'v1.15.4',
    'avaplatform/icm-relayer': 'v1.8.4',
  },
};

// PINS with some of one network's pins moved.
const movedPins = (network: 'mainnet' | 'testnet', moved: Record<string, string>): VersionPins => ({
  ...PINS,
  [network]: { ...PINS[network], ...moved },
});

const doc = (title: string, filePath: string, extra: Partial<PinnedDoc> = {}): PinnedDoc => ({
  product: 'avalanchego',
  section: 'APIs',
  paths: [{ path: filePath }],
  outputPath: `content/docs/${filePath.replace(/\.md$/, '.mdx')}`,
  title,
  description: `${title}.`,
  ...extra,
});

const RELAYER_DOC = doc('Run a Relayer', 'relayer/README.md', { product: 'icm-relayer', section: 'Cross-Chain' });

// The report's fetches come from `files` (null is a 404); any other URL fails the test, so a test also proves what the
// report did not fetch.
function fetchFrom(files: Map<string, string | null>) {
  const fetched: string[] = [];
  const fetchText = async (url: string) => {
    fetched.push(url);
    const text = files.get(url);
    if (text === undefined) throw new Error(`Unexpected fetch: ${url}`);
    return text;
  };
  return { fetchText, fetched };
}

const lineCount = (text: string) => (text === '' ? 0 : text.split('\n').length);

// Every old line counts as removed and every new line as added: enough to tell the calls apart.
const fakeDiff = () =>
  vi.fn((oldText: string, newText: string) => ({
    added: lineCount(newText),
    removed: lineCount(oldText),
    diff: `-${oldText}\n+${newText}`,
  }));

const row = (fields: Partial<Row>): Row => ({
  title: 'Page',
  status: 'unchanged',
  oldPath: 'page.md',
  newPath: 'page.md',
  added: 0,
  removed: 0,
  diff: '',
  oldUrl: `${AVALANCHEGO_BLOB}/v1.15.4/page.md`,
  newUrl: `${AVALANCHEGO_BLOB}/v1.16.0/page.md`,
  ...fields,
});

const mainnetReport = (rows: Row[], to = 'v1.16.0'): DocsReport => ({
  sections: [{ product: 'avalanchego', network: 'mainnet', from: 'v1.15.4', to, rows }],
});

const reportWithOneMissingAt = (tag: string) =>
  mainnetReport([row({ title: 'Kept' }), row({ title: 'Gone', status: 'missing', newUrl: null })], tag);

// One changed file per size, each diff a run of its own letter so a test can find it in the text.
const reportWithDiffs = (sizes: number[]) =>
  mainnetReport(
    sizes.map((size, i) => {
      const letter = 'abcdefghij'[i];
      return row({
        title: `Page ${letter}`,
        status: 'changed',
        oldPath: `${letter}.md`,
        newPath: `${letter}.md`,
        added: 1,
        removed: 0,
        diff: `+${letter.repeat(size - 1)}`,
        oldUrl: `${AVALANCHEGO_BLOB}/v1.15.4/${letter}.md`,
        newUrl: `${AVALANCHEGO_BLOB}/v1.16.0/${letter}.md`,
      });
    }),
  );

describe('buildDocsReport', () => {
  it('classifies unchanged, changed, moved and missing files', async () => {
    const docs = [
      doc('Same', 'same.md'),
      doc('Edited', 'edited.md'),
      doc('Moved', 'new/moved.md', { paths: [{ path: 'new/moved.md', from: 'v1.16.0' }, { path: 'old/moved.md' }] }),
      doc('Gone', 'gone.md'),
    ];
    const { fetchText } = fetchFrom(
      new Map([
        [`${AVALANCHEGO_RAW}/v1.15.4/same.md`, 'same'],
        [`${AVALANCHEGO_RAW}/v1.16.0/same.md`, 'same'],
        [`${AVALANCHEGO_RAW}/v1.15.4/edited.md`, 'before'],
        [`${AVALANCHEGO_RAW}/v1.16.0/edited.md`, 'after'],
        [`${AVALANCHEGO_RAW}/v1.15.4/old/moved.md`, 'moved'],
        [`${AVALANCHEGO_RAW}/v1.16.0/new/moved.md`, 'moved and edited'],
        [`${AVALANCHEGO_RAW}/v1.15.4/gone.md`, 'gone'],
        [`${AVALANCHEGO_RAW}/v1.16.0/gone.md`, null],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('mainnet', { 'avaplatform/avalanchego': 'v1.16.0' }),
      docs,
      fetchText,
      diffText: fakeDiff(),
    });

    const rows = report.sections[0].rows;
    expect(rows.map((r) => r.status)).toEqual(['unchanged', 'changed', 'moved', 'missing']);
    expect(rows[0]).toMatchObject({ title: 'Same', added: 0, removed: 0, diff: '' });
    expect(rows[1]).toMatchObject({
      title: 'Edited',
      added: 1,
      removed: 1,
      diff: '-before\n+after',
      oldUrl: `${AVALANCHEGO_BLOB}/v1.15.4/edited.md`,
      newUrl: `${AVALANCHEGO_BLOB}/v1.16.0/edited.md`,
    });
    expect(rows[2]).toMatchObject({
      oldPath: 'old/moved.md',
      newPath: 'new/moved.md',
      diff: '-moved\n+moved and edited',
    });
    expect(rows[3]).toMatchObject({ title: 'Gone', newPath: 'gone.md', newUrl: null, diff: '' });
  });

  it('reports only the pins that moved', async () => {
    const { fetchText, fetched } = fetchFrom(
      new Map([
        [`${AVALANCHEGO_RAW}/v1.15.4/same.md`, 'same'],
        [`${AVALANCHEGO_RAW}/v1.16.0-fuji/same.md`, 'same'],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('testnet', { 'avaplatform/avalanchego': 'v1.16.0-fuji' }),
      docs: [doc('Same', 'same.md'), RELAYER_DOC],
      fetchText,
      diffText: fakeDiff(),
    });

    expect(report.sections).toHaveLength(1);
    expect(report.sections[0]).toMatchObject({
      product: 'avalanchego',
      network: 'testnet',
      from: 'v1.15.4',
      to: 'v1.16.0-fuji',
    });
    expect(report.sections[0].rows.map((r) => r.title)).toEqual(['Same']);
    expect(fetched).toHaveLength(2);
  });

  it('uses the relayer tag prefix', async () => {
    const { fetchText, fetched } = fetchFrom(
      new Map([
        [`${RELAYER_RAW}/icm-relayer-v1.8.4/relayer/README.md`, 'old readme'],
        [`${RELAYER_RAW}/icm-relayer-v1.8.5/relayer/README.md`, 'new readme'],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('mainnet', { 'avaplatform/icm-relayer': 'v1.8.5' }),
      docs: [doc('Same', 'same.md'), RELAYER_DOC],
      fetchText,
      diffText: fakeDiff(),
    });

    expect(report.sections).toHaveLength(1);
    expect(report.sections[0]).toMatchObject({
      product: 'icm-relayer',
      network: 'mainnet',
      from: 'v1.8.4',
      to: 'v1.8.5',
    });
    expect(fetched.every((url) => /\/icm-relayer-v1\.8\.[45]\//.test(url))).toBe(true);
    expect(report.sections[0].rows[0]).toMatchObject({
      status: 'changed',
      oldUrl: 'https://github.com/ava-labs/icm-services/blob/icm-relayer-v1.8.4/relayer/README.md',
      newUrl: 'https://github.com/ava-labs/icm-services/blob/icm-relayer-v1.8.5/relayer/README.md',
    });
  });

  it('counts a file that is new at the tag as changed, every line added', async () => {
    const diffText = fakeDiff();
    const { fetchText } = fetchFrom(
      new Map([
        [`${AVALANCHEGO_RAW}/v1.15.4/new.md`, null],
        [`${AVALANCHEGO_RAW}/v1.16.0/new.md`, 'one\ntwo'],
        [`${AVALANCHEGO_RAW}/v1.15.4/old/renamed.md`, null],
        [`${AVALANCHEGO_RAW}/v1.16.0/new/renamed.md`, 'three'],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('mainnet', { 'avaplatform/avalanchego': 'v1.16.0' }),
      docs: [
        doc('New', 'new.md'),
        // Its path history says it moved, but the old tag has no file to move from.
        doc('Renamed', 'new/renamed.md', {
          paths: [{ path: 'new/renamed.md', from: 'v1.16.0' }, { path: 'old/renamed.md' }],
        }),
      ],
      fetchText,
      diffText,
    });

    expect(diffText).toHaveBeenCalledWith('', 'one\ntwo');
    const [created, renamed] = report.sections[0].rows;
    expect(created).toMatchObject({
      status: 'changed',
      added: 2,
      removed: 0,
      oldUrl: null,
      newUrl: `${AVALANCHEGO_BLOB}/v1.16.0/new.md`,
    });
    expect(renamed).toMatchObject({ status: 'changed', added: 1, removed: 0, oldUrl: null });
  });

  it('adds a row for an embedded file only when the page at the new tag links to it', async () => {
    const page = doc('C-Chain Configs', 'cchain/config.md', { embeds: [{ paths: [{ path: 'vmconfig/config.md' }] }] });
    const files = (newPage: string) =>
      new Map([
        [`${AVALANCHEGO_RAW}/v1.15.4/cchain/config.md`, 'page'],
        [`${AVALANCHEGO_RAW}/v1.16.0/cchain/config.md`, newPage],
        [`${AVALANCHEGO_RAW}/v1.15.4/vmconfig/config.md`, null],
        [`${AVALANCHEGO_RAW}/v1.16.0/vmconfig/config.md`, 'shared options'],
      ]);
    const build = (newPage: string) => {
      const fetch = fetchFrom(files(newPage));
      const report = buildDocsReport({
        oldVersions: PINS,
        newVersions: movedPins('mainnet', { 'avaplatform/avalanchego': 'v1.16.0' }),
        docs: [page],
        fetchText: fetch.fetchText,
        diffText: fakeDiff(),
      });
      return { report, fetched: fetch.fetched };
    };

    const linked = build('See the [shared options](../vmconfig/config.md#apis).');
    const linkedRows = (await linked.report).sections[0].rows;
    expect(linkedRows.map((r) => [r.status, r.newPath])).toEqual([
      ['changed', 'cchain/config.md'],
      ['changed', 'vmconfig/config.md'],
    ]);
    expect(linkedRows[1].title).toContain('C-Chain Configs');

    const unlinked = build('No shared options yet.');
    expect((await unlinked.report).sections[0].rows).toHaveLength(1);
    expect(unlinked.fetched.some((url) => url.includes('vmconfig'))).toBe(false);
  });

  it('gives no section when no pinned doc follows a pin that moved', async () => {
    const { fetchText, fetched } = fetchFrom(new Map());
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('mainnet', { 'avaplatform/subnet-evm': 'v1.15.5' }),
      docs: [doc('Same', 'same.md'), RELAYER_DOC],
      fetchText,
      diffText: fakeDiff(),
    });

    expect(report).toEqual({ sections: [] });
    expect(fetched).toEqual([]);
  });

  it('passes a failed fetch on instead of calling the file missing', async () => {
    const fetchText = async () => {
      throw new Error('Could not fetch: HTTP 503');
    };
    await expect(
      buildDocsReport({
        oldVersions: PINS,
        newVersions: movedPins('mainnet', { 'avaplatform/avalanchego': 'v1.16.0' }),
        docs: [doc('Same', 'same.md')],
        fetchText,
        diffText: fakeDiff(),
      }),
    ).rejects.toThrow('HTTP 503');
  });
});

describe('renderDocsReport', () => {
  it('renders a table per moved pin, then each diff collapsed', () => {
    const text = renderDocsReport(
      mainnetReport([
        row({ title: 'Same' }),
        row({ title: 'Edited', status: 'changed', added: 1, removed: 1, diff: '-before\n+after' }),
        row({ title: 'Moved', status: 'moved', oldPath: 'old/moved.md', newPath: 'new/moved.md' }),
        row({ title: 'Gone', status: 'missing', newPath: 'gone.md', newUrl: null }),
      ]),
    );

    expect(text.match(/\| Page \| Status \| Lines \|/g)).toHaveLength(1);
    expect(text).toContain('AvalancheGo');
    expect(text).toContain('v1.15.4');
    expect(text).toContain('v1.16.0');
    expect(text).toContain('| +1 -1 |');
    expect(text).toContain('moved from `old/moved.md`');
    expect(text).toContain('<details><summary>Edited</summary>');
    expect(text).toContain('```diff\n-before\n+after\n```');
    // A moved file with the same text has no diff to show.
    expect(text).not.toContain('<summary>Moved</summary>');
    // A re-run checks out the commit of the first run, so only a new run from master sees the fixed path.
    expect(text).toContain(
      'fix the path in `scripts/pinned-docs.mjs` on master in its own PR, then run this workflow again from master (Actions, Run workflow)',
    );
    expect(text).not.toContain('re-run');
  });

  it('fences a diff with more backticks than it holds, so upstream text cannot close the block', () => {
    const diff = '+````\n+</details>\n+<img src=x onerror=alert(1)>';
    const text = renderDocsReport(mainnetReport([row({ title: 'Edited', status: 'changed', diff })]));
    expect(text).toContain(`\`\`\`\`\`diff\n${diff}\n\`\`\`\`\`\n`);
  });

  it('stays within the budget by cutting the largest diffs', () => {
    const text = renderDocsReport(reportWithDiffs([50000, 30000, 100]), 60000);
    expect(text.length).toBeLessThanOrEqual(60000);
    expect(text).toContain('/blob/'); // the cut diff became links
    expect(text).not.toContain('a'.repeat(1000));
    expect(text).toContain(`${AVALANCHEGO_BLOB}/v1.15.4/a.md`);
    expect(text).toContain(`${AVALANCHEGO_BLOB}/v1.16.0/a.md`);
    expect(text).toContain('b'.repeat(29999));
    expect(text).toContain('c'.repeat(99));
  });

  it('keeps every diff when the text fits', () => {
    const text = renderDocsReport(reportWithDiffs([500, 100]), 60000);
    expect(text).toContain('a'.repeat(499));
    expect(text).not.toContain('/blob/');
  });

  it('says in one line that no pinned doc pin moved', () => {
    const text = renderDocsReport({ sections: [] });
    expect(text).not.toContain('\n');
    expect(text).toMatch(/no pinned doc/i);
  });
});

describe('docsStatus', () => {
  it('fails the status when a file is missing', () => {
    expect(docsStatus(reportWithOneMissingAt('v1.16.0'))).toEqual({
      state: 'failure',
      description: '1 file missing at v1.16.0',
    });
  });

  it('counts a file missing at the same tag on both networks once', () => {
    const missing = row({ status: 'missing', newUrl: null });
    const report: DocsReport = {
      sections: [
        { product: 'avalanchego', network: 'mainnet', from: 'v1.15.4', to: 'v1.16.0', rows: [missing] },
        { product: 'avalanchego', network: 'testnet', from: 'v1.16.0-fuji', to: 'v1.16.0', rows: [missing] },
        {
          product: 'icm-relayer',
          network: 'mainnet',
          from: 'v1.8.4',
          to: 'v1.8.5',
          rows: [missing, row({ status: 'missing', newPath: 'other.md', newUrl: null })],
        },
      ],
    };
    expect(docsStatus(report)).toEqual({
      state: 'failure',
      description: '1 file missing at v1.16.0; 2 files missing at icm-relayer-v1.8.5',
    });
  });

  it('passes when every file is found, naming the tags', () => {
    const report: DocsReport = {
      sections: [
        { product: 'avalanchego', network: 'mainnet', from: 'v1.15.4', to: 'v1.16.0', rows: [row({})] },
        { product: 'avalanchego', network: 'testnet', from: 'v1.15.4', to: 'v1.16.0-fuji', rows: [row({})] },
      ],
    };
    expect(docsStatus(report)).toEqual({
      state: 'success',
      description: 'All pinned docs found at v1.16.0, v1.16.0-fuji',
    });
  });

  it('passes when no pinned doc pin moved', () => {
    const status = docsStatus({ sections: [] });
    expect(status.state).toBe('success');
    expect(status.description).toMatch(/no pinned doc/i);
  });

  it('keeps the description within 140 characters', () => {
    const sections = Array.from({ length: 30 }, (_, i) => ({
      product: 'avalanchego' as const,
      network: 'mainnet' as const,
      from: 'v1.15.4',
      to: `v1.16.${i}`,
      rows: [row({ status: 'missing', newUrl: null })],
    }));
    expect(docsStatus({ sections }).description.length).toBeLessThanOrEqual(140);
  });
});

// Review Focus 5: a bump of one pin alone gives one table for it, with its tag in the URLs and the status.
describe('a bump of one pin', () => {
  it('reports a Fuji-only bump in one Fuji table and names its tag', async () => {
    const { fetchText } = fetchFrom(
      new Map([
        [`${AVALANCHEGO_RAW}/v1.15.4/same.md`, 'same'],
        [`${AVALANCHEGO_RAW}/v1.16.0-fuji/same.md`, 'same'],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('testnet', { 'avaplatform/avalanchego': 'v1.16.0-fuji' }),
      docs: [doc('Same', 'same.md'), RELAYER_DOC],
      fetchText,
      diffText: fakeDiff(),
    });
    const text = renderDocsReport(report);

    expect(text.match(/\| Page \| Status \| Lines \|/g)).toHaveLength(1);
    expect(text).toContain('Fuji');
    expect(text).not.toContain('Mainnet');
    expect(docsStatus(report)).toEqual({ state: 'success', description: 'All pinned docs found at v1.16.0-fuji' });
  });

  it('reports a relayer-only bump in one table and names the prefixed tag', async () => {
    const { fetchText } = fetchFrom(
      new Map([
        [`${RELAYER_RAW}/icm-relayer-v1.8.4/relayer/README.md`, 'readme'],
        [`${RELAYER_RAW}/icm-relayer-v1.8.5/relayer/README.md`, null],
      ]),
    );
    const report = await buildDocsReport({
      oldVersions: PINS,
      newVersions: movedPins('mainnet', { 'avaplatform/icm-relayer': 'v1.8.5' }),
      docs: [doc('Same', 'same.md'), RELAYER_DOC],
      fetchText,
      diffText: fakeDiff(),
    });
    const text = renderDocsReport(report);

    expect(text.match(/\| Page \| Status \| Lines \|/g)).toHaveLength(1);
    expect(text).toContain('ICM Relayer');
    expect(text).toContain('icm-relayer-v1.8.5');
    expect(docsStatus(report)).toEqual({ state: 'failure', description: '1 file missing at icm-relayer-v1.8.5' });
  });
});

describe('fetchFile', () => {
  const URL = `${AVALANCHEGO_RAW}/v1.16.0/same.md`;
  const recordWaits = () => {
    const waits: number[] = [];
    return { waits, wait: async (ms: number) => void waits.push(ms) };
  };

  it('reads a 404 as missing, with no retry', async () => {
    const get = vi.fn(async () => ({ status: 404, text: '404: Not Found' }));
    const { waits, wait } = recordWaits();
    await expect(fetchFile(URL, { get, wait })).resolves.toBeNull();
    expect(get).toHaveBeenCalledTimes(1);
    expect(waits).toEqual([]);
  });

  it('never reads a 500 as missing: it retries twice, then throws', async () => {
    const get = vi.fn(async () => ({ status: 500, text: 'oops' }));
    const { waits, wait } = recordWaits();
    await expect(fetchFile(URL, { get, wait })).rejects.toThrow(URL);
    expect(get).toHaveBeenCalledTimes(3);
    expect(waits).toHaveLength(2);
  });

  it('retries a network error or a 429 until the file comes', async () => {
    const answers = [
      () => Promise.reject(new Error('ECONNRESET')),
      () => Promise.resolve({ status: 429, text: '' }),
      () => Promise.resolve({ status: 200, text: 'same' }),
    ];
    const get = vi.fn(() => answers[get.mock.calls.length - 1]());
    const { wait } = recordWaits();
    await expect(fetchFile(URL, { get, wait })).resolves.toBe('same');
    expect(get).toHaveBeenCalledTimes(3);
  });
});

describe('gitDiff', () => {
  it('diffs with git, leaving out the file header', () => {
    expect(gitDiff('a\nb\n', 'a\nc\n')).toEqual({ added: 1, removed: 1, diff: '@@ -1,2 +1,2 @@\n a\n-b\n+c' });
    expect(gitDiff('a', 'b')).toMatchObject({ added: 1, removed: 1 });
  });

  it('gives an empty diff for the same text', () => {
    expect(gitDiff('same\n', 'same\n')).toEqual({ added: 0, removed: 0, diff: '' });
  });

  it('adds every line of a file that is new', () => {
    expect(gitDiff('', 'x\ny\n')).toEqual({ added: 2, removed: 0, diff: '@@ -0,0 +1,2 @@\n+x\n+y' });
  });
});

describe('the command line', () => {
  const run = (args: string[]) =>
    spawnSync(process.execPath, ['scripts/bump-docs-report.mjs', ...args], { encoding: 'utf8' });

  it('writes the report and the status, and prints the report', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'bump-docs-report-test-'));
    try {
      const pins = path.join(dir, 'versions.json');
      writeFileSync(pins, JSON.stringify(PINS));
      const out = path.join(dir, 'report.md');
      const status = path.join(dir, 'status.json');

      const result = run([pins, pins, out, status]);

      expect(result.status).toBe(0);
      expect(result.stdout).toMatch(/no pinned doc/i);
      expect(readFileSync(out, 'utf8')).toBe(result.stdout);
      expect(JSON.parse(readFileSync(status, 'utf8'))).toMatchObject({ state: 'success' });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('exits 1 with a message when it cannot read the pins', () => {
    const result = run(['missing-old.json', 'missing-new.json', 'out.md', 'status.json']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('missing-old.json');
  });
});
