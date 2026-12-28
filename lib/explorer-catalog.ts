/**
 * Resolve an explorer URL's chain segment against the catalog.
 */

import l1ChainsData from "@/constants/l1-chains.json";
import { L1Chain } from "@/types/stats";
import { isBareAliasOf } from "@/lib/chain-alias";
import type { PchainNetwork } from "@/lib/pchain-explorer";

const CATALOG = l1ChainsData as L1Chain[];

const catalogs = new Map<PchainNetwork, Map<string, L1Chain>>();

/** The network's catalog chains by EVM chain ID: Fuji's are the testnet entries. One map per network, built once. */
export function catalogOf(network: PchainNetwork = "mainnet"): Map<string, L1Chain> {
  let byId = catalogs.get(network);
  if (!byId) {
    const testnet = network === "fuji";
    byId = new Map(CATALOG.filter((c) => (c.isTestnet === true) === testnet).map((c) => [String(c.chainId), c]));
    catalogs.set(network, byId);
  }
  return byId;
}

const bySubnets = new Map<PchainNetwork, Map<string, L1Chain>>();

/** The network's catalog chains by subnet ID, for the ones that have a subnet. One map per network, built once. */
export function catalogBySubnet(network: PchainNetwork = "mainnet"): Map<string, L1Chain> {
  let bySubnet = bySubnets.get(network);
  if (!bySubnet) {
    bySubnet = new Map([...catalogOf(network).values()].filter((c) => c.subnetId).map((c) => [String(c.subnetId), c]));
    bySubnets.set(network, bySubnet);
  }
  return bySubnet;
}

/** Each network's C-Chain EVM chain ID: the Primary Network's chain, downtown in the City. */
export const C_CHAIN_ID: Record<PchainNetwork, string> = { mainnet: "43114", fuji: "43113" };

export function wantsTestnet(network: string): boolean {
  return network === "fuji" || network === "testnet";
}

export const TESTNET_COUNTERPART: Record<string, string> = {
  "c-chain": "c-chain", // 43114 ↔ 43113
  beam: "beam-l1", // 4337 ↔ 13337
  dexalot: "dexalot-l1", // 432204 ↔ 432201
  kite: "kiteai", // 2366 ↔ 2368
  // Add pairs here as their testnet indexing comes online.
};

export const MAINNET_COUNTERPART: Record<string, string> = Object.fromEntries(
  Object.entries(TESTNET_COUNTERPART).map(([m, t]) => [t, m]),
);

/** The catalog entry a URL addresses, if any. */
export function resolveCatalogChain(network: string, slug: string | undefined): L1Chain | undefined {
  if (!slug) return undefined;
  const testnet = wantsTestnet(network);
  const candidates = CATALOG.filter((c) => c.slug === slug);
  const exact = candidates.find((c) => (c.isTestnet === true) === testnet);
  if (exact) return exact;
  const pairSlug = testnet ? TESTNET_COUNTERPART[slug] : MAINNET_COUNTERPART[slug];
  const pair = pairSlug
    ? CATALOG.find((c) => c.slug === pairSlug && (c.isTestnet === true) === testnet)
    : undefined;
  return pair ?? candidates[0];
}

/** Whether this URL points at a chain the explorer has no data for. */
export function isUnindexedChain(network: string, slug: string | undefined): boolean {
  return resolveCatalogChain(network, slug)?.isIndexed === false;
}

/** Chains named `slug` that are not entitled to it as a bare alias. */
export function findAliasClaimants(network: string, slug: string | undefined): L1Chain[] {
  if (!slug) return [];
  const testnet = wantsTestnet(network);
  return CATALOG.filter(
    (c) =>
      (c.isTestnet === true) === testnet &&
      !c.aliasVerified &&
      isBareAliasOf(slug, c.chainName),
  );
}

/**
 * The chains worth listing: those whose validator set is still active.
 *
 * `isActive` is written by scripts/enrich-chains.ts --prune from the P-Chain's
 * own view (getAllValidatorsAt at the proposed height), so it counts legacy
 * Subnet validators as well as ACP-77 L1 seats. 68 of the 357 catalog entries
 * are active on mainnet as of the last enrichment.
 */
export function activeChains(opts?: { testnet?: boolean }): L1Chain[] {
  return CATALOG.filter((c) => {
    if (c.isActive === false) return false;
    if (opts?.testnet === undefined) return true;
    return (c.isTestnet === true) === opts.testnet;
  });
}
