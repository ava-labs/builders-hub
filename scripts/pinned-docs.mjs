// @ts-check

/**
 * The docs pages built from a release of avalanchego or the ICM relayer, and the helpers that find each page's file
 * at the release scripts/versions.json pins.
 *
 * The bump workflow runs this module with bare Node and installs nothing: import only Node built-ins and
 * ./pick-release-version.mjs.
 */

import { compareVersions } from './pick-release-version.mjs';

/** @typedef {'avalanchego' | 'icm-relayer'} Product */

/** @typedef {'APIs' | 'Primary Network' | 'Avalanche L1s' | 'Cross-Chain'} Section */

/**
 * A network as scripts/versions.json names it.
 * @typedef {'mainnet' | 'testnet'} PinNetwork
 */

/**
 * A network as the docs name it: the Fuji copy of a page serves the testnet pin.
 * @typedef {'mainnet' | 'fuji'} DocsNetwork
 */

/**
 * The parsed scripts/versions.json: per network, each pin key's version.
 * @typedef {{ mainnet?: Record<string, string>, testnet?: Record<string, string> }} VersionPins
 */

/**
 * @typedef {object} ProductInfo
 * @property {string} repo the GitHub repo, owner/name
 * @property {string} pinKey the key of its pin in scripts/versions.json
 * @property {string} tagPrefix what its git tags put before the version
 * @property {string} name the product name a page shows
 */

/**
 * @typedef {object} PathStep
 * @property {string} path the file's path in the repo
 * @property {string} [from] the first release with the file at this path; the oldest path has none
 */

/**
 * @typedef {object} PinnedDoc
 * @property {Product} product
 * @property {Section} section the utils/remote-content section whose parser formats the page
 * @property {PathStep[]} paths newest first: a moved file lists each path it had
 * @property {{ paths: PathStep[] }[]} [embeds] files whose sections the page embeds where it links to them
 * @property {string} outputPath
 * @property {string} title
 * @property {string} description
 */

/** @type {Record<Product, ProductInfo>} */
export const PRODUCTS = {
  avalanchego: { repo: 'ava-labs/avalanchego', pinKey: 'avaplatform/avalanchego', tagPrefix: '', name: 'AvalancheGo' },
  'icm-relayer': {
    repo: 'ava-labs/icm-services',
    pinKey: 'avaplatform/icm-relayer',
    tagPrefix: 'icm-relayer-',
    name: 'ICM Relayer',
  },
};

/** @type {PinnedDoc[]} */
export const PINNED_DOCS = [
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'api/admin/service.md' }],
    outputPath: 'content/docs/rpcs/other/index.mdx',
    title: 'Admin RPC',
    description: 'This page is an overview of the Admin RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'api/health/service.md' }],
    outputPath: 'content/docs/rpcs/other/health-rpc.mdx',
    title: 'Health RPC',
    description: 'This page is an overview of the Health RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'api/info/service.md' }],
    outputPath: 'content/docs/rpcs/other/info-rpc.mdx',
    title: 'Info RPC',
    description: 'This page is an overview of the Info RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'api/metrics/service.md' }],
    outputPath: 'content/docs/rpcs/other/metrics-rpc.mdx',
    title: 'Metrics RPC',
    description: 'This page is an overview of the Metrics RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'indexer/service.md' }],
    outputPath: 'content/docs/rpcs/other/index-rpc.mdx',
    title: 'Index RPC',
    description: 'This page is an overview of the Index RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'vms/platformvm/service.md' }],
    outputPath: 'content/docs/rpcs/p-chain/index.mdx',
    title: 'AvalancheGo P-Chain RPC',
    description: 'This page is an overview of the P-Chain RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'vms/avm/service.md' }],
    outputPath: 'content/docs/rpcs/x-chain/index.mdx',
    title: 'AvalancheGo X-Chain RPC',
    description: 'This page is an overview of the X-Chain RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'vms/evm/imp/cchain/service.md' }],
    outputPath: 'content/docs/rpcs/c-chain/index.mdx',
    title: 'AvalancheGo C-Chain RPC',
    description: 'This page is an overview of the C-Chain RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'graft/subnet-evm/plugin/evm/service.md' }],
    outputPath: 'content/docs/rpcs/subnet-evm/index.mdx',
    title: 'Subnet-EVM RPC',
    description: 'This page describes the RPC endpoints available for Subnet-EVM based blockchains.',
  },
  {
    product: 'avalanchego',
    section: 'APIs',
    paths: [{ path: 'vms/proposervm/service.md' }],
    outputPath: 'content/docs/rpcs/other/proposervm-rpc.mdx',
    title: 'ProposerVM RPC',
    description: 'This page is an overview of the ProposerVM RPC associated with AvalancheGo.',
  },
  {
    product: 'avalanchego',
    section: 'Primary Network',
    paths: [{ path: 'vms/platformvm/config/config.md' }],
    outputPath: 'content/docs/nodes/chain-configs/primary-network/p-chain.mdx',
    title: 'P-Chain Configs',
    description: 'This page describes the configuration options available for the P-Chain.',
  },
  {
    product: 'avalanchego',
    section: 'Primary Network',
    paths: [{ path: 'vms/evm/imp/cchain/config.md' }],
    embeds: [{ paths: [{ path: 'vms/evm/imp/vmconfig/config.md' }] }],
    outputPath: 'content/docs/nodes/chain-configs/primary-network/c-chain.mdx',
    title: 'C-Chain Configs',
    description: 'This page describes the configuration options available for the C-Chain.',
  },
  {
    product: 'avalanchego',
    section: 'Primary Network',
    paths: [{ path: 'vms/avm/config.md' }],
    outputPath: 'content/docs/nodes/chain-configs/primary-network/x-chain.mdx',
    title: 'X-Chain Configs',
    description: 'This page describes the configuration options available for the X-Chain.',
  },
  {
    product: 'avalanchego',
    section: 'Primary Network',
    paths: [{ path: 'config/config.md' }],
    outputPath: 'content/docs/nodes/configure/configs-flags.mdx',
    title: 'AvalancheGo Config Flags',
    description: 'This page lists all available configuration options for AvalancheGo nodes.',
  },
  {
    product: 'avalanchego',
    section: 'Avalanche L1s',
    paths: [{ path: 'subnets/config.md' }],
    outputPath: 'content/docs/nodes/chain-configs/avalanche-l1s/avalanche-l1-configs.mdx',
    title: 'Avalanche L1 Configs',
    description: 'This page describes the configuration options available for Avalanche L1s.',
  },
  {
    product: 'avalanchego',
    section: 'Avalanche L1s',
    paths: [{ path: 'graft/subnet-evm/plugin/evm/config/config.md' }],
    outputPath: 'content/docs/nodes/chain-configs/avalanche-l1s/subnet-evm.mdx',
    title: 'Subnet-EVM Configs',
    description: 'This page describes the configuration options available for the Subnet-EVM.',
  },
  {
    product: 'avalanchego',
    section: 'Cross-Chain',
    paths: [{ path: 'vms/platformvm/warp/README.md' }],
    outputPath: 'content/docs/cross-chain/avalanche-warp-messaging/deep-dive.mdx',
    title: 'Deep Dive into ICM',
    description: 'Learn about Avalanche Warp Messaging, a cross-Avalanche L1 communication protocol on Avalanche.',
  },
  {
    product: 'icm-relayer',
    section: 'Cross-Chain',
    paths: [{ path: 'relayer/README.md' }],
    outputPath: 'content/docs/cross-chain/avalanche-warp-messaging/run-relayer.mdx',
    title: 'Run a Relayer',
    description: 'Reference relayer implementation for cross-chain Avalanche Interchain Message delivery.',
  },
  {
    product: 'avalanchego',
    section: 'Cross-Chain',
    paths: [{ path: 'vms/evm/imp/cchain/warp/README.md' }],
    outputPath: 'content/docs/cross-chain/avalanche-warp-messaging/evm-integration.mdx',
    title: 'Integration with EVM',
    description:
      'Avalanche Warp Messaging provides a basic primitive for signing and verifying messages between Avalanche L1s.',
  },
];

/**
 * The version a network pins for a product.
 *
 * @param {Product} product
 * @param {PinNetwork} network
 * @param {VersionPins} versions
 * @returns {string}
 */
export function pinVersion(product, network, versions) {
  const { pinKey } = PRODUCTS[product];
  const pin = versions[network]?.[pinKey];
  if (typeof pin !== 'string') throw new Error(`No ${network} pin for ${pinKey}`);
  // A page with one path never reaches compareVersions in resolvePath, so a typo or a release candidate would
  // otherwise become a URL. Throwing here lets the caller leave the page out.
  compareVersions(pin, pin);
  return pin;
}

/**
 * The git ref of a product's release.
 *
 * @param {Product} product
 * @param {string} version
 * @returns {string}
 */
export function pinRef(product, version) {
  return `${PRODUCTS[product].tagPrefix}${version}`;
}

/**
 * The file's path at `version`, or null when the file did not exist yet. A step applies from its `from` release on
 * (vX.Y.Z-fuji sorts below vX.Y.Z), and a step with no `from` always applies.
 *
 * @param {PathStep[]} paths newest first
 * @param {string} version
 * @returns {string | null}
 */
export function resolvePath(paths, version) {
  return paths.find((step) => !step.from || compareVersions(version, step.from) >= 0)?.path ?? null;
}

/**
 * @param {Product} product
 * @param {string} ref
 * @param {string} path
 * @returns {string}
 */
export function rawUrl(product, ref, path) {
  return `https://raw.githubusercontent.com/${PRODUCTS[product].repo}/${ref}/${path}`;
}

/**
 * @param {Product} product
 * @param {string} ref
 * @param {string} path
 * @returns {string}
 */
export function blobUrl(product, ref, path) {
  return `https://github.com/${PRODUCTS[product].repo}/blob/${ref}/${path}`;
}

/**
 * The blob URL of the file's folder, ending in /: the base that relative links in the file resolve against.
 *
 * @param {Product} product
 * @param {string} ref
 * @param {string} path
 * @returns {string}
 */
export function blobDirUrl(product, ref, path) {
  return new URL('.', blobUrl(product, ref, path)).href;
}

// Every link destination, found from its `](` as embedSections (utils/remote-content/shared.mts) finds a link to the
// embedded file, so a link with no text or with brackets in its text counts too. Text that only looks like a link
// costs one fetch the page does not use, never a missed embed.
const MARKDOWN_LINK = /\]\(([^)]+)\)/g;

/**
 * @param {string} destination a markdown link destination, maybe in angle brackets
 * @param {URL} base
 * @returns {string | null} the absolute URL without its #fragment, or null when the destination is not a URL
 */
function resolveLink(destination, base) {
  const unwrapped = destination.match(/^<([^<>\n]*)>$/)?.[1] ?? destination;
  try {
    return new URL(unwrapped, base).href.split('#')[0];
  } catch {
    // Upstream text can hold a destination that does not parse (http://[x); it links nowhere.
    return null;
  }
}

/**
 * Whether a markdown link in the page points at the file at `targetBlobUrl` (any #fragment), resolved the way
 * embedSections (utils/remote-content/shared.mts) resolves it. A page that does not link to an embedded file needs no
 * fetch of it.
 *
 * @param {string} content the page's markdown
 * @param {string} pageDirUrl the blob URL of the page's folder, ending in /
 * @param {string} targetBlobUrl
 * @returns {boolean}
 */
export function pageLinksTo(content, pageDirUrl, targetBlobUrl) {
  const base = new URL(pageDirUrl);
  const target = new URL(targetBlobUrl).href;
  return [...content.matchAll(MARKDOWN_LINK)].some(([, destination]) => resolveLink(destination, base) === target);
}

const DOCS_DIR = 'content/docs';

/** Where the Fuji copies of pinned pages go, at the same path as under content/docs. */
export const FUJI_DOCS_DIR = 'content/docs-fuji';

/**
 * @param {string} outputPath
 * @returns {string} the path inside content/docs
 */
function docsRelativePath(outputPath) {
  // Fuji copies and docs URLs mirror content/docs, so another path is a caller's mistake: fail loud.
  if (!outputPath.startsWith(`${DOCS_DIR}/`)) throw new Error(`Not a page under ${DOCS_DIR}/: ${outputPath}`);
  return outputPath.slice(DOCS_DIR.length + 1);
}

/**
 * @param {string} outputPath a pinned page's output path, under content/docs
 * @returns {string} the output path of its Fuji copy
 */
export function fujiOutputPath(outputPath) {
  return `${FUJI_DOCS_DIR}/${docsRelativePath(outputPath)}`;
}

/**
 * The site URL of a pinned page, or of its Fuji copy: content/docs/rpcs/p-chain/index.mdx is /docs/rpcs/p-chain on
 * Mainnet and /docs/fuji/rpcs/p-chain on Fuji.
 *
 * @param {string} outputPath a pinned page's output path, under content/docs
 * @param {DocsNetwork} network
 * @returns {string}
 */
export function docsUrl(outputPath, network) {
  const slug = docsRelativePath(outputPath)
    .replace(/\.mdx$/, '')
    .replace(/\/index$/, '');
  return `${network === 'fuji' ? '/docs/fuji' : '/docs'}/${slug}`;
}
