import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compareVersions } from '@/scripts/pick-release-version.mjs';
import {
  PINNED_DOCS,
  PRODUCTS,
  blobDirUrl,
  blobUrl,
  docsUrl,
  fujiOutputPath,
  pageLinksTo,
  pinRef,
  pinVersion,
  rawUrl,
  resolvePath,
} from '@/scripts/pinned-docs.mjs';
import { embedSections } from '@/utils/remote-content/shared.mts';

describe('pinned docs', () => {
  it('picks the path for the release that has it', () => {
    const paths = [{ path: 'new.md', from: 'v1.15.4' }, { path: 'old.md' }];
    expect(resolvePath(paths, 'v1.15.3')).toBe('old.md');
    expect(resolvePath(paths, 'v1.15.4')).toBe('new.md');
    expect(resolvePath(paths, 'v1.16.0-fuji')).toBe('new.md');
    expect(resolvePath([{ path: 'later.md', from: 'v1.16.0' }], 'v1.15.4')).toBeNull();
  });

  it('lists 19 pinned pages and no branch name', () => {
    expect(PINNED_DOCS).toHaveLength(19);
    const v = JSON.parse(readFileSync('scripts/versions.json', 'utf8'));
    for (const doc of PINNED_DOCS) {
      const ref = pinRef(doc.product, pinVersion(doc.product, 'mainnet', v));
      expect(rawUrl(doc.product, ref, resolvePath(doc.paths, pinVersion(doc.product, 'mainnet', v))!)).not.toMatch(
        /\/(master|main)\//,
      );
    }
  });

  it('every committed pin is a release version', () => {
    const v = JSON.parse(readFileSync('scripts/versions.json', 'utf8'));
    for (const network of ['mainnet', 'testnet']) {
      for (const { pinKey } of Object.values(PRODUCTS)) {
        expect(compareVersions(v[network][pinKey], v[network][pinKey])).toBe(0);
      }
    }
  });

  it('reads a pin and rejects one that is missing or not a release version', () => {
    const versions = { mainnet: { 'avaplatform/avalanchego': 'v1.15.4-rc.0', 'avaplatform/icm-relayer': 'v1.8.4' } };
    expect(pinVersion('icm-relayer', 'mainnet', versions)).toBe('v1.8.4');
    expect(() => pinVersion('avalanchego', 'mainnet', versions)).toThrow('Not a release version: v1.15.4-rc.0');
    expect(() => pinVersion('avalanchego', 'testnet', versions)).toThrow('No testnet pin for avaplatform/avalanchego');
  });

  it('maps output paths to docs urls', () => {
    expect(docsUrl('content/docs/rpcs/p-chain/index.mdx', 'mainnet')).toBe('/docs/rpcs/p-chain');
    expect(docsUrl('content/docs/rpcs/other/health-rpc.mdx', 'fuji')).toBe('/docs/fuji/rpcs/other/health-rpc');
    expect(fujiOutputPath('content/docs/rpcs/p-chain/index.mdx')).toBe('content/docs-fuji/rpcs/p-chain/index.mdx');
  });

  it('refuses a page outside content/docs', () => {
    expect(() => fujiOutputPath('content/docs-fuji/rpcs/p-chain/index.mdx')).toThrow('Not a page under content/docs/');
  });

  it('builds the relayer ref with its prefix', () => {
    expect(pinRef('icm-relayer', 'v1.8.4')).toBe('icm-relayer-v1.8.4');
  });

  it('builds the raw, blob and folder urls of a file at a ref', () => {
    const ref = 'icm-relayer-v1.8.4';
    expect(rawUrl('icm-relayer', ref, 'relayer/README.md')).toBe(
      'https://raw.githubusercontent.com/ava-labs/icm-services/icm-relayer-v1.8.4/relayer/README.md',
    );
    expect(blobUrl('icm-relayer', ref, 'relayer/README.md')).toBe(
      'https://github.com/ava-labs/icm-services/blob/icm-relayer-v1.8.4/relayer/README.md',
    );
    expect(blobDirUrl('icm-relayer', ref, 'relayer/README.md')).toBe(
      'https://github.com/ava-labs/icm-services/blob/icm-relayer-v1.8.4/relayer/',
    );
  });

  it('sees a relative link to the embedded file', () => {
    const dir = 'https://github.com/ava-labs/avalanchego/blob/v1.16.0/vms/evm/imp/cchain/';
    const target = 'https://github.com/ava-labs/avalanchego/blob/v1.16.0/vms/evm/imp/vmconfig/config.md';
    expect(pageLinksTo('See [shared](../vmconfig/config.md#apis).', dir, target)).toBe(true);
    expect(pageLinksTo('No link here.', dir, target)).toBe(false);
  });

  // build:remote fetches an embed only when pageLinksTo is true, so it must see every link embedSections embeds for.
  it('sees the links to the embedded file that embedSections sees', () => {
    const ref = 'v1.16.0';
    const embedPath = 'vms/evm/imp/vmconfig/config.md';
    const pageDir = blobDirUrl('avalanchego', ref, 'vms/evm/imp/cchain/config.md');
    const meta = {
      contentUrl: pageDir,
      embedContentUrl: blobDirUrl('avalanchego', ref, embedPath),
      embedSourceUrl: rawUrl('avalanchego', ref, embedPath),
    };
    const links = [
      '../vmconfig/config.md',
      '<../vmconfig/config.md>',
      'https://github.com/ava-labs/avalanchego/blob/v1.16.0/vms/evm/imp/vmconfig/config.md#apis',
      '../vmconfig/other.md',
      'config.md',
      'https://github.com/ava-labs/avalanchego/blob/master/vms/evm/imp/vmconfig/config.md',
      '#apis',
      'http://[not-a-url',
    ];
    for (const link of links) {
      const page = `## Shared Options\n\nSee the [shared options](${link}).\n`;
      const embeds = embedSections(page, '## APIs\n\nShared text.\n', meta) !== page;
      expect(pageLinksTo(page, pageDir, blobUrl('avalanchego', ref, embedPath)), link).toBe(embeds);
    }

    // embedSections finds a link from its `](`, so it also embeds for an absolute link with no text or with brackets in
    // its text, which replaceRelativeLinks leaves alone. A fetch the page then does not use is the safe side, so only
    // this direction must hold: when embedSections embeds, pageLinksTo is true.
    const target = blobUrl('avalanchego', ref, embedPath);
    for (const link of [`[](${target})`, `[a [b] c](${target})`]) {
      const page = `## Shared Options\n\nSee ${link}.\n`;
      expect(embedSections(page, '## APIs\n\nShared text.\n', meta), link).not.toBe(page);
      expect(pageLinksTo(page, pageDir, target), link).toBe(true);
    }
  });
});
