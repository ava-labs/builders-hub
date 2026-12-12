"use client";

import { useEffect, useState } from "react";
import { ArrowLeftRight, ArrowRight, Box, Coins, Hash, Server, Wallet } from "lucide-react";
import { cn } from "@/lib/utils";
import l1ChainsData from "@/constants/l1-chains.json";
import { ICM_STATUS_LABEL, type IcmMessage } from "@/lib/icm-message";
import type { L1Chain } from "@/types/stats";
import { hasRealChainLogo, isPchainNetwork, pchainApiPath, type PchainNetwork, type SearchResult } from "@/lib/pchain-explorer";
import { catalogOf } from "@/lib/explorer-catalog";
import { lookupTransactionAcrossChains } from "@/lib/cross-chain-lookup";
import { readIndexedChainIds } from "@/components/explorer-v2/validator-stats";
import { toStatsChainId } from "@/lib/dedicated-stats";
import { buildTxUrl, buildAddressUrl, buildBlockUrl } from "@/utils/eip3091";
import { SOFT_READ, isOk, statusOf } from "@/lib/explorer-soft-status";

/* ------------------------------------------------------------------ */
/* The one chain-suggestion engine behind every explorer search bar    */
/* (portal + chain pages): a builder can look a chain up by whatever   */
/* they have in hand — name, slug, EVM chain ID, subnet ID, or         */
/* blockchain ID — and the row says which of those matched.            */
/* ------------------------------------------------------------------ */

export interface ChainHit {
  slug: string;
  name: string;
  logo?: string;
  subnetId?: string;
  blockchainId?: string;
  evmChainId?: string;
  isTestnet: boolean;
  hasExplorer: boolean;
  href: string;
  aliases: string[];
}

export interface ChainMatch {
  chain: ChainHit;
  /** the attribute that earned the row its seat, for the detail line */
  matched: { field: "name" | "chain id" | "subnet id" | "blockchain id"; value: string };
}

/* The P-Chain on one network. The Fuji one shows only in a Fuji box. */
const pchainHit = (network: PchainNetwork): ChainHit => ({
  slug: "p-chain",
  name: "P-Chain",
  logo: "https://images.ctfassets.net/gcj8jwzm6086/42aMwoCLblHOklt6Msi6tm/1e64aa637a8cead39b2db96fe3225c18/pchain-square.svg",
  subnetId: "11111111111111111111111111111111LpoYY",
  isTestnet: network === "fuji",
  hasExplorer: true,
  href: `/explorer/${network}/p-chain`,
  aliases: ["p-chain", "pchain", "platform chain", "platform", "primary network"],
});

export const CHAIN_INDEX: ChainHit[] = [
  pchainHit("mainnet"),
  pchainHit("fuji"),
  ...(l1ChainsData as L1Chain[]).filter((c) => c.isActive !== false).map((c) => {
    // An RPC drives a chain's explorer. A Fuji entry also needs the stats
    // API to index it, and only the live indexed set can tell that:
    // matchChains checks it per box (fujiExplorable).
    const hasExplorer = !!c.rpcUrl;
    // testnet deployments live under the fuji network segment — the chain
    // layout resolves same-slug pairs by that segment
    const net = c.isTestnet === true ? "fuji" : "mainnet";
    return {
      slug: c.slug,
      // the Primary Network chain goes by its short name everywhere in the explorer
      name: c.slug === "c-chain" ? "C-Chain" : c.chainName || c.slug,
      logo: hasRealChainLogo(c.chainLogoURI) ? c.chainLogoURI : undefined,
      subnetId: c.subnetId || undefined,
      blockchainId: c.blockchainId || undefined,
      evmChainId: c.chainId,
      isTestnet: c.isTestnet === true,
      hasExplorer,
      // no RPC → no explorer to drive; the accounts page still knows the chain
      href: hasExplorer ? `/explorer/${net}/${c.slug}` : `/explorer/${net}/${c.slug}/accounts`,
      aliases: [
        (c.chainName || "").toLowerCase(),
        c.slug.toLowerCase(),
        ...(c.slug === "c-chain" ? ["contract chain", "cchain", "avax"] : []),
      ].filter(Boolean),
    };
  }),
];

const truncMiddle = (id: string, max = 24) =>
  id.length <= max ? id : `${id.slice(0, max - 8)}…${id.slice(-6)}`;

/* Score one chain against the query across every attribute; the best-
   scoring attribute becomes the row's "matched by" detail. Identifier
   fields outrank name substrings — a pasted subnet ID is a far stronger
   signal than a two-letter name fragment. */
function scoreChain(c: ChainHit, q: string, qLower: string): { score: number; matched: ChainMatch["matched"] } | null {
  let score = 0;
  let matched: ChainMatch["matched"] | null = null;
  const consider = (s: number, field: ChainMatch["matched"]["field"], value: string) => {
    if (s > score) {
      score = s;
      matched = { field, value };
    }
  };

  if (qLower.length >= 2) {
    for (const a of c.aliases) {
      if (a === qLower) consider(40, "name", c.name);
      else if (a.startsWith(qLower)) consider(30, "name", c.name);
      else if (a.includes(qLower)) consider(20, "name", c.name);
    }
  }
  if (c.evmChainId && /^\d+$/.test(q)) {
    if (c.evmChainId === q) consider(45, "chain id", c.evmChainId);
    else if (q.length >= 3 && c.evmChainId.startsWith(q)) consider(15, "chain id", c.evmChainId);
  }
  // CB58 is case-sensitive, so pasted prefixes compare exactly
  if (c.subnetId && q.length >= 4 && c.subnetId.startsWith(q)) {
    consider(c.subnetId === q ? 50 : 35, "subnet id", c.subnetId);
  }
  if (c.blockchainId) {
    const isHex = c.blockchainId.startsWith("0x");
    if (isHex && qLower.startsWith("0x") && qLower.length >= 6 && c.blockchainId.toLowerCase().startsWith(qLower)) {
      consider(c.blockchainId.length === qLower.length ? 50 : 35, "blockchain id", c.blockchainId);
    } else if (!isHex && q.length >= 4 && c.blockchainId.startsWith(q)) {
      consider(c.blockchainId === q ? 50 : 35, "blockchain id", c.blockchainId);
    }
  }

  return matched ? { score, matched } : null;
}

/* A Fuji chain whose explorer works: the C-Chain always, any other chain
   only when the stats API indexes it. The catalog's isIndexed flag is
   wrong for most Fuji entries, so it never stands in for the indexed set. */
function fujiExplorable(slug: string, chainId: string | undefined, indexed: Set<string> | null): boolean {
  return slug === "c-chain" || (!!chainId && !!indexed?.has(toStatsChainId(chainId)));
}

/** Query → the chains of one network, scored: identifiers (chain/subnet/
 *  blockchain IDs) beat name prefixes beat substrings; live P-Chain
 *  validator weight breaks ties. A Fuji box lists the Fuji P-Chain and the
 *  Fuji chains whose explorer works; `indexed` is the stats API's indexed
 *  set, null while it loads. */
export function matchChains(
  query: string,
  live: Map<string, number> | null,
  network: PchainNetwork = "mainnet",
  indexed: Set<string> | null = null,
): ChainMatch[] {
  const q = query.trim();
  if (q.length < 2) return [];
  const qLower = q.toLowerCase();
  const fuji = network === "fuji";
  return CHAIN_INDEX.filter((c) => c.isTestnet === fuji && (!fuji || c.slug === "p-chain" || (c.hasExplorer && fujiExplorable(c.slug, c.evmChainId, indexed))))
    .map((c) => ({ c, hit: scoreChain(c, q, qLower) }))
    .filter((s): s is { c: ChainHit; hit: NonNullable<ReturnType<typeof scoreChain>> } => s.hit !== null)
    .sort((a, b) => {
      if (a.hit.score !== b.hit.score) return b.hit.score - a.hit.score;
      const av = live?.get(a.c.subnetId ?? "") ?? 0;
      const bv = live?.get(b.c.subnetId ?? "") ?? 0;
      if (av !== bv) return bv - av;
      return a.c.name.localeCompare(b.c.name);
    })
    // one row per destination, best score wins
    .filter((s, i, arr) => arr.findIndex((o) => o.c.href === s.c.href) === i)
    .slice(0, 7)
    .map((s) => ({ chain: s.c, matched: s.hit.matched }));
}

/* identifiers stay identifiers on Enter: these shapes never auto-navigate
   to a chain-name hit — the dropdown offers chains, Enter searches */
export const looksLikeIdentifier = (q: string) =>
  /^\d+$/.test(q) || /^0x[a-fA-F0-9]+$/.test(q) || /^NodeID-/.test(q) ||
  /^([XP]-)?(avax|fuji|custom)1[02-9ac-hj-np-z]{30,}$/i.test(q) ||
  /^[1-9A-HJ-NP-Za-km-z]{40,}$/.test(q);

function ChainLogo({ uri, name }: { uri?: string; name: string }) {
  const [broken, setBroken] = useState(false);
  if (!uri || broken) {
    return (
      <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-zinc-200 font-mono text-[10px] font-bold uppercase text-zinc-400 dark:border-zinc-800 dark:text-zinc-500">
        {name.charAt(0)}
      </span>
    );
  }
  return (
    <img src={uri} alt="" onError={() => setBroken(true)} className="h-6 w-6 shrink-0 rounded-full object-contain" />
  );
}

/* ------------------------------------------------------------------ */
/* Entity suggestions — the dropdown's answer to "what will Enter do?" */
/* Unambiguous shapes (heights, NodeIDs, 0x addresses) resolve         */
/* instantly; tx hashes race every chain's RPC, CB58 IDs ask the       */
/* P-Chain search API then the X-Chain's tx/asset probes, and a bech32 */
/* address asks each UTXO chain whether it holds the account — all     */
/* debounced and cached per query so a pasted id costs one lookup      */
/* total and the Enter key reuses the same cache.                      */
/* ------------------------------------------------------------------ */

/* How a P-Chain search result renders. "chain" comes from a CreateChainTx
   id, whose page is the L1's own detail view rather than the creating tx. */
const PCHAIN_HIT: Record<string, { icon: EntityHit["icon"]; label: string }> = {
  block: { icon: "block", label: "Block" },
  chain: { icon: "block", label: "Blockchain" },
  node: { icon: "node", label: "Validator node" },
  address: { icon: "address", label: "Address" },
  tx: { icon: "tx", label: "Transaction" },
};

export interface EntityHit {
  icon: "tx" | "block" | "address" | "node" | "icm" | "asset";
  label: string;
  id: string;
  /** null while searching or when nothing claimed the identifier */
  href: string | null;
  /** right-hand side: the chain that claimed it, or a status line */
  detail: string;
  logo?: string;
  status: "ready" | "searching" | "notfound";
}

/* The chains a pasted tx hash is raced across: the chains of the box's
   network that the explorer indexes. A hit opens /explorer/{network}/{slug}/tx,
   and an unindexed chain has no tx page there; several of their RPCs refuse
   a browser's read as well. Without the indexed set, the catalog's flag
   stands in on mainnet; on Fuji only the C-Chain races (fujiExplorable). */
export function raceChains(
  indexed: Set<string> | null,
  network: PchainNetwork = "mainnet",
  chains: L1Chain[] = l1ChainsData as L1Chain[],
): L1Chain[] {
  if (network === "fuji") return chains.filter((c) => c.isTestnet === true && fujiExplorable(c.slug, c.chainId, indexed));
  return chains.filter((c) => !c.isTestnet && (indexed ? indexed.has(toStatsChainId(c.chainId)) : c.isIndexed !== false));
}

const txRaceCache = new Map<string, Promise<{ found: boolean; chain?: L1Chain }>>();
/** lookupTransactionAcrossChains over the network's indexed chains, one race
 *  per network and hash per session: the dropdown resolves it and the Enter
 *  key gets the answer for free. */
export function lookupTxAcrossChainsCached(hash: string, network: PchainNetwork = "mainnet") {
  const key = `${network}:${hash.toLowerCase()}`;
  let p = txRaceCache.get(key);
  if (!p) {
    p = readIndexedChainIds().then((indexed) => lookupTransactionAcrossChains(hash, raceChains(indexed, network)));
    txRaceCache.set(key, p);
  }
  return p;
}

/* What the X-Chain API can tell a CB58 id is: tx or genesis asset. There is
   no x-api "search" resource, so the id is probed as a tx first and an
   asset second: a CreateAssetTx id names an asset that has no tx page.
   "unknown": a probe failed twice (an upstream timeout, a 5xx), so the id may
   still be an X-Chain tx. Only a 404 from both probes is "none". */
export interface XchainHit {
  type: "tx" | "asset" | "none" | "unknown";
  id: string;
}

type Probe = "yes" | "no" | "unknown";

/** One X-Chain probe: yes on a 2xx, no on a 404, unknown on any other answer. A failed read is asked once more. */
async function xchainHas(network: string, resource: "tx" | "asset", q: string, retry = true): Promise<Probe> {
  const res = await fetch(`/api/xchain/${network}/${resource}/${encodeURIComponent(q)}`, SOFT_READ).catch(() => null);
  if (res && isOk(res)) return "yes";
  if (res && statusOf(res) === 404) return "no";
  return retry ? xchainHas(network, resource, q, false) : "unknown";
}

const XCHAIN_HIT: Record<"tx" | "asset", { icon: EntityHit["icon"]; label: string }> = {
  tx: { icon: "tx", label: "Transaction" },
  asset: { icon: "asset", label: "Asset" },
};

const xchainSearchCache = new Map<string, Promise<XchainHit>>();
/** One probe pair per id per session, shared by the dropdown row and Enter. An unknown answer is not kept: the next
 *  call asks again. */
export function xchainSearchCached(network: string, q: string): Promise<XchainHit> {
  const key = `${network}:${q}`;
  const kept = xchainSearchCache.get(key);
  if (kept) return kept;
  const read = (async (): Promise<XchainHit> => {
    const tx = await xchainHas(network, "tx", q);
    if (tx === "yes") return { type: "tx", id: q };
    const asset = await xchainHas(network, "asset", q);
    if (asset === "yes") return { type: "asset", id: q };
    return { type: tx === "no" && asset === "no" ? "none" : "unknown", id: q };
  })();
  xchainSearchCache.set(key, read);
  void read.then((hit) => {
    if (hit.type === "unknown" && xchainSearchCache.get(key) === read) xchainSearchCache.delete(key);
  });
  return read;
}

/** Whether an X-Chain answer names a page to open. */
export const xchainFound = (hit: XchainHit): hit is XchainHit & { type: "tx" | "asset" } =>
  hit.type === "tx" || hit.type === "asset";

/** The X-Chain's answer to a CB58 id as an entity row. */
export function xchainHit(q: string, network: string, found: XchainHit): EntityHit {
  if (found.type === "unknown") {
    return { icon: "tx", label: "Chain ID", id: q, href: null, detail: "The X-Chain did not answer. Try again", status: "notfound" };
  }
  return found.type === "none"
    ? { icon: "tx", label: "Chain ID", id: q, href: null, detail: "Nothing matched", status: "notfound" }
    : {
        ...XCHAIN_HIT[found.type],
        id: q,
        href: `/explorer/${network}/x-chain/${found.type}/${found.id}`,
        detail: "X-Chain",
        status: "ready",
      };
}

/* A bech32 address is one account seen from two chains — `X-`/`P-` are
   prefixes on the same `avax1…` payload, not different addresses. An
   explicit prefix is a chain selector and skips the probes; a bare address
   asks each chain whether it holds the account (balance, UTXOs, atomic
   memory, tx history) and earns a row per claimant, so an address with
   activity on both chains offers both pages. An address no chain has
   touched still lands on the P-Chain page, whose empty state is the
   honest answer. */
export interface Bech32Hit {
  chain: "p-chain" | "x-chain";
  /** the address as the target page's API knows it: bare on P, X- prefixed on X */
  id: string;
}

/** What one chain's probe learned: it holds the address, it does not, or the
 *  read failed and nothing is known. */
export type Holds = "yes" | "no" | "unknown";

/** A probe's answer from its read. A timeout, a soft 504, a 429 or a 5xx is
 *  unknown, never a miss; another error status (a 404, a 400) is a miss. */
export async function holdsOf<T>(res: Response, has: (d: T) => boolean): Promise<Holds> {
  if (!isOk(res)) {
    const s = statusOf(res);
    return s === 429 || s >= 500 ? "unknown" : "no";
  }
  return has((await res.json()) as T) ? "yes" : "no";
}

/** a string balance/amount that is present and nonzero */
const nz = (v?: string) => v !== undefined && v !== "0";

interface PAddress {
  utxoCount?: number;
  utxos?: unknown[];
  fundedBy?: unknown;
  balance?: { total?: string };
  breakdown?: { atomicMemoryUnlocked?: string; atomicMemoryLocked?: string };
}
const pHas = (d: PAddress) =>
  (d.utxoCount ?? 0) > 0 ||
  (d.utxos?.length ?? 0) > 0 ||
  !!d.fundedBy ||
  nz(d.balance?.total) ||
  nz(d.breakdown?.atomicMemoryUnlocked) ||
  nz(d.breakdown?.atomicMemoryLocked);

function pchainAddressHas(network: string, bare: string): Promise<Holds> {
  return fetch(pchainApiPath(network, `address/${encodeURIComponent(bare)}`), SOFT_READ)
    .then((res) => holdsOf(res, pHas))
    .catch(() => "unknown" as const);
}

interface XAddress {
  transactions?: unknown[];
  balances?: { balance?: string; utxoCount?: number }[];
}
const xHas = (d: XAddress) =>
  (d.transactions?.length ?? 0) > 0 || (d.balances ?? []).some((b) => nz(b.balance) || (b.utxoCount ?? 0) > 0);

/* The X-Chain node answers "has a UTXO" in about 0.1 s. The explorer API's
   address read walks the whole history: 3 to 32 s cold, and the proxy cuts
   it at 15 s. So a UTXO settles it; only an address with none waits for the
   history read, as a drained address still has its txs. The history read
   starts at once either way: it also warms the address page's own read. */
function xchainAddressHas(network: string, bare: string): Promise<Holds> {
  const history = fetch(`/api/xchain/${network}/address/${encodeURIComponent(bare)}`, SOFT_READ)
    .then((res) => holdsOf(res, xHas))
    .catch(() => "unknown" as const);
  const utxo = { jsonrpc: "2.0", id: 1, method: "avm.getUTXOs", params: { addresses: [`X-${bare}`], limit: 1, encoding: "hex" } };
  return fetch(`/api/avalanche-api/${network}/ext/bc/X`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(utxo),
  })
    .then(async (res) => (res.ok && ((await res.json()).result?.utxos?.length ?? 0) > 0 ? ("yes" as const) : history))
    .catch(() => history);
}

const holdsCache = new Map<string, Promise<Holds>>();
/** One probe per chain and address per session. An unknown answer is dropped
 *  once it settles, so the next ask reads again; a clean miss is kept. */
function holdsCached(key: string, probe: () => Promise<Holds>): Promise<Holds> {
  const kept = holdsCache.get(key);
  if (kept) return kept;
  const read = probe();
  holdsCache.set(key, read);
  void read.then((h) => {
    if (h === "unknown" && holdsCache.get(key) === read) holdsCache.delete(key);
  });
  return read;
}

export interface Bech32Answer {
  /** the chains that hold the address, P-Chain first; the P-Chain alone when no chain is known to */
  hits: Bech32Hit[];
  /** the chains whose probe failed: the next call asks them again */
  unknown: Bech32Hit["chain"][];
}

/** The two probes' answers as hits. P-Chain first, so Enter keeps its
 *  long-standing default when both chains claim the address. */
export function bech32Answer(bare: string, p: Holds, x: Holds): Bech32Answer {
  const hits: Bech32Hit[] = [];
  if (p === "yes") hits.push({ chain: "p-chain", id: bare });
  if (x === "yes") hits.push({ chain: "x-chain", id: `X-${bare}` });
  if (hits.length === 0) hits.push({ chain: "p-chain", id: bare });
  const unknown: Bech32Hit["chain"][] = [];
  if (p === "unknown") unknown.push("p-chain");
  if (x === "unknown") unknown.push("x-chain");
  return { hits, unknown };
}

/** The chains that hold an address, shared by the dropdown and Enter. A
 *  prefix selects the chain with no probe. */
export function bech32AddressCached(network: string, q: string): Promise<Bech32Answer> {
  const bare = q.replace(/^[xp]-/i, "");
  const prefix = /^([xp])-/i.exec(q)?.[1].toLowerCase();
  if (prefix === "x") return Promise.resolve({ hits: [{ chain: "x-chain", id: `X-${bare}` }], unknown: [] });
  if (prefix === "p") return Promise.resolve({ hits: [{ chain: "p-chain", id: bare }], unknown: [] });
  return Promise.all([
    holdsCached(`p:${network}:${bare}`, () => pchainAddressHas(network, bare)),
    holdsCached(`x:${network}:${bare}`, () => xchainAddressHas(network, bare)),
  ]).then(([p, x]) => bech32Answer(bare, p, x));
}

const pchainSearchCache = new Map<string, Promise<SearchResult>>();
function pchainSearchCached(network: string, q: string): Promise<SearchResult> {
  const key = `${network}:${q}`;
  let p = pchainSearchCache.get(key);
  if (!p) {
    // a failed search reads as "none" for this call, but is not kept: the next call asks again
    const read: Promise<SearchResult> = fetch(pchainApiPath(network, "search", { q }))
      .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
      .catch(() => {
        if (pchainSearchCache.get(key) === read) pchainSearchCache.delete(key);
        return { type: "none" as const, id: q };
      });
    p = read;
    pchainSearchCache.set(key, p);
  }
  return p;
}

const icmLookupCache = new Map<string, Promise<IcmMessage | null>>();
/** One lookup per message ID per session. Only ever reached after both the EVM
 *  race and the P-Chain search came back empty, so the ordinary path, a hash
 *  that is a transaction, never pays for it. */
function icmLookupCached(hash: string): Promise<IcmMessage | null> {
  const key = hash.toLowerCase();
  let p = icmLookupCache.get(key);
  if (!p) {
    p = fetch(`/api/icm/message/${key}`, SOFT_READ)
      .then((res) => (isOk(res) ? res.json() : null))
      .then((body) => (body && !body.error ? (body as IcmMessage) : null))
      .catch(() => null);
    icmLookupCache.set(key, p);
  }
  return p;
}

/* The message lookup takes no network, so a Fuji box opens only a message
   that touches a Fuji chain. */
const touchesFuji = (m: IcmMessage) =>
  [m.sourceEvmChainId, m.destinationEvmChainId, m.deliveredOnEvmChainId].some(
    (id) => id !== undefined && catalogOf("fuji").has(String(id)),
  );

/** Where this search bar's Enter key sends each shape — the entity row
 *  must point at the same place. */
export interface EntityTargets {
  network: string;
  /** base + display name for plain block heights */
  blockBase: string;
  blockChainName: string;
  /** base + display name for 0x addresses */
  evmAddressBase: string;
  evmAddressChainName: string;
  /** base + display name for a plain height the P-Chain does not have; when
   *  set, a height waits on the P-Chain search (the network search) */
  heightFallback?: { base: string; chainName: string };
}

/** A plain height's row. With a fallback chain, a height opens on blockBase
 *  only when the P-Chain search found that block; any other height opens on
 *  the fallback chain, whose heights run far past the P-Chain tip. */
export function heightHit(q: string, targets: EntityTargets, found?: SearchResult): EntityHit {
  const other = targets.heightFallback && found?.type !== "block" ? targets.heightFallback : null;
  return {
    icon: "block", label: "Block", id: q,
    href: buildBlockUrl(other?.base ?? targets.blockBase, q),
    detail: other?.chainName ?? targets.blockChainName,
    status: "ready",
  };
}

/** heightHit after the P-Chain search, one lookup per height per session:
 *  the dropdown's row and the Enter key share it. */
export function heightHitCached(q: string, targets: EntityTargets): Promise<EntityHit> {
  return pchainSearchCached(targets.network, q).then((found) => heightHit(q, targets, found));
}

const chainName = (c: Bech32Hit["chain"]) => (c === "x-chain" ? "X-Chain" : "P-Chain");

/** The row while the chains whose probe failed are asked again. */
export function bech32Pending(q: string, unknown: Bech32Hit["chain"][]): EntityHit {
  const chains = unknown.map(chainName).join(" and ");
  return { icon: "address", label: "Address", id: q, href: null, detail: `Asking the ${chains} again…`, status: "searching" };
}

/** An address answer's rows: one per chain that holds it, then one that
 *  names the chains that did not answer, so a missing row has a reason. */
export function bech32Rows(q: string, network: string, found: Bech32Answer): EntityHit[] {
  const rows: EntityHit[] = found.hits.map((h) => ({
    icon: "address",
    label: "Address",
    id: q,
    href: `/explorer/${network}/${h.chain}/address/${h.id}`,
    detail: chainName(h.chain),
    status: "ready",
  }));
  if (found.unknown.length === 0) return rows;
  const chains = found.unknown.map(chainName).join(" and ");
  return [...rows, { icon: "address", label: "Address", id: q, href: null, detail: `The ${chains} did not answer`, status: "notfound" }];
}

const ENTITY_DEBOUNCE_MS = 350;

/* One entity resolution can be two rows: a bare bech32 address that both
   the P-Chain and X-Chain claim gets an "Address" row per chain. */
export function useSearchEntity(query: string, targets: EntityTargets): EntityHit[] {
  const q = query.trim();
  const [resolved, setResolved] = useState<{ q: string; hits: EntityHit[] } | null>(null);

  const isTxHash = /^0x[a-fA-F0-9]{64}$/.test(q);
  // bech32 asks each UTXO chain whether it holds the account (below) —
  // a bare avax1… is also CB58-shaped, so it must not reach the CB58 probes
  const isBech32 = /^([XP]-)?(avax|fuji|custom)1[02-9ac-hj-np-z]{30,}$/i.test(q);
  const isCb58 = /^[1-9A-HJ-NP-Za-km-z]{40,}$/.test(q) && !isBech32;
  // with a fallback chain, a plain height asks the P-Chain whether it has it
  const isAskedHeight = !!targets.heightFallback && /^\d+$/.test(q);

  useEffect(() => {
    if (!isTxHash && !isCb58 && !isAskedHeight && !isBech32) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      if (isAskedHeight) {
        const hit = await heightHitCached(q, targets);
        if (!cancelled) setResolved({ q, hits: [hit] });
      } else if (isTxHash) {
        // the race stays on the box's network: a Fuji box never opens a mainnet chain
        const net = isPchainNetwork(targets.network) ? targets.network : "mainnet";
        const race = await lookupTxAcrossChainsCached(q, net);
        if (cancelled) return;
        if (race.found && race.chain) {
          setResolved({
            q,
            hits: [{
              icon: "tx", label: "Transaction", id: q,
              href: buildTxUrl(`/explorer/${net}/${race.chain.slug}`, q),
              detail: race.chain.chainName,
              logo: hasRealChainLogo(race.chain.chainLogoURI) ? race.chain.chainLogoURI : undefined,
              status: "ready",
            }],
          });
          return;
        }
        // no EVM chain claimed it — a hex P-Chain tx id is still possible
        const r = await pchainSearchCached(targets.network, q);
        if (cancelled) return;
        if (r.type !== "none") {
          setResolved({
            q,
            hits: [{ ...(PCHAIN_HIT[r.type] ?? PCHAIN_HIT.tx), id: q, href: `/explorer/${targets.network}/p-chain/${r.type}/${r.id}`, detail: "P-Chain", status: "ready" }],
          });
          return;
        }

        const found = await icmLookupCached(q);
        if (cancelled) return;
        const icm = found && (net !== "fuji" || touchesFuji(found)) ? found : null;
        setResolved({
          q,
          hits: [icm
            ? { icon: "icm", label: "Interchain message", id: q, href: `/explorer/${targets.network}/icm/${icm.messageId}`, detail: ICM_STATUS_LABEL[icm.status] ?? "Interchain message", status: "ready" }
            : { icon: "tx", label: "Transaction", id: q, href: null, detail: "No chain claims this hash", status: "notfound" }],
        });
      } else if (isBech32) {
        let found = await bech32AddressCached(targets.network, q);
        if (cancelled) return;
        // a failed probe is asked once more, and the row says so meanwhile
        if (found.unknown.length > 0) {
          setResolved({ q, hits: [bech32Pending(q, found.unknown)] });
          found = await bech32AddressCached(targets.network, q);
          if (cancelled) return;
        }
        setResolved({ q, hits: bech32Rows(q, targets.network, found) });
      } else {
        // CB58 — a P-Chain or X-Chain id: the search API answers for the
        // P-Chain; on a miss the X-Chain's tx/asset probes take over
        const r = await pchainSearchCached(targets.network, q);
        if (cancelled) return;
        if (r.type !== "none") {
          setResolved({
            q,
            hits: [{ ...(PCHAIN_HIT[r.type] ?? PCHAIN_HIT.tx), id: q, href: `/explorer/${targets.network}/p-chain/${r.type}/${r.id}`, detail: "P-Chain", status: "ready" }],
          });
          return;
        }
        const x = await xchainSearchCached(targets.network, q);
        if (cancelled) return;
        setResolved({ q, hits: [xchainHit(q, targets.network, x)] });
      }
    }, ENTITY_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [q, isTxHash, isCb58, isBech32, isAskedHeight, targets.network]);

  if (!q) return [];

  // instant shapes — no network round-trip, mirrors Enter exactly
  if (/^\d+$/.test(q) && !isAskedHeight) return [heightHit(q, targets)];
  if (/^NodeID-[1-9A-HJ-NP-Za-km-z]{30,}$/.test(q)) {
    return [{ icon: "node", label: "Validator node", id: q, href: `/explorer/${targets.network}/p-chain/node/${q}`, detail: "P-Chain", status: "ready" }];
  }
  if (/^0x[a-fA-F0-9]{40}$/.test(q)) {
    return [{ icon: "address", label: "Address", id: q, href: buildAddressUrl(targets.evmAddressBase, q), detail: targets.evmAddressChainName, status: "ready" }];
  }

  // async shapes — the resolved answer when it's in, a searching row until
  if (isTxHash || isCb58 || isBech32 || isAskedHeight) {
    if (resolved && resolved.q === q) return resolved.hits;
    return [{
      icon: isAskedHeight ? "block" : isBech32 ? "address" : "tx",
      label: isTxHash ? "Transaction" : isAskedHeight ? "Block" : isBech32 ? "Address" : "Chain ID",
      id: q,
      href: null,
      detail: isTxHash ? "Searching every chain…" : isAskedHeight ? "Searching the P-Chain…" : "Searching the P-Chain and X-Chain…",
      status: "searching",
    }];
  }
  return [];
}

const ENTITY_ICONS = { tx: Hash, block: Box, address: Wallet, node: Server, icm: ArrowLeftRight, asset: Coins } as const;

/** The entity row: what the identifier in the box resolves to, and where
 *  Enter (or a click) lands. Sits above the chain suggestions. */
export function EntityHitRow({ hit, onSelect }: { hit: EntityHit; onSelect: (href: string) => void }) {
  const Icon = ENTITY_ICONS[hit.icon];
  return (
    <button
      type="button"
      disabled={hit.href === null}
      onMouseDown={(e) => {
        e.preventDefault();
        if (hit.href) onSelect(hit.href);
      }}
      className={cn(
        "group/entity flex w-full items-center gap-3 border-b border-zinc-100 px-4 py-3 text-left transition-colors dark:border-zinc-900",
        hit.href ? "hover:bg-zinc-50 dark:hover:bg-zinc-900" : "cursor-default",
      )}
    >
      <Icon className="h-4 w-4 shrink-0 text-zinc-400 dark:text-zinc-500" />
      <span className="min-w-0 flex-1">
        <span className="block font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">
          {hit.label}
        </span>
        <span className="block truncate font-mono text-[12px] text-zinc-700 dark:text-zinc-300">
          {truncMiddle(hit.id, 40)}
        </span>
      </span>
      {hit.status === "searching" ? (
        <span className="flex shrink-0 items-center gap-2 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-zinc-400 dark:bg-zinc-500" />
          {hit.detail}
        </span>
      ) : hit.status === "notfound" ? (
        <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-[#E6212F]">
          {hit.detail}
        </span>
      ) : (
        <span className="flex shrink-0 items-center gap-2">
          {hit.logo && <img src={hit.logo} alt="" className="h-4 w-4 rounded-full object-contain" />}
          <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-zinc-900 dark:text-zinc-100">
            {hit.detail}
          </span>
          <ArrowRight className="h-3.5 w-3.5 text-[#E6212F] transition-transform group-hover/entity:translate-x-0.5" />
        </span>
      )}
    </button>
  );
}

/** One suggestion row, shared by every explorer search dropdown: logo,
 *  name, which attribute matched, network tag, live validators, and where
 *  the row leads. mousedown beats blur so rows stay clickable. */
export function ChainHitRow({
  match,
  selected,
  validators,
  onSelect,
  onHover,
}: {
  match: ChainMatch;
  selected: boolean;
  validators?: number;
  onSelect: () => void;
  onHover?: () => void;
}) {
  const { chain, matched } = match;
  return (
    <button
      type="button"
      onMouseDown={(e) => {
        e.preventDefault();
        onSelect();
      }}
      onMouseEnter={onHover}
      className={cn(
        "group/hit flex w-full items-center gap-3 px-4 py-3 text-left transition-colors",
        selected ? "bg-zinc-50 dark:bg-zinc-900" : "hover:bg-zinc-50 dark:hover:bg-zinc-900",
      )}
    >
      <ChainLogo uri={chain.logo} name={chain.name} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-zinc-900 dark:text-zinc-100">
          {chain.name}
        </span>
        <span className="block truncate font-mono text-[10px] uppercase tracking-[0.12em] text-zinc-400 dark:text-zinc-500">
          {matched.field} · {truncMiddle(matched.value)}
        </span>
      </span>
      {chain.isTestnet && (
        <span className="shrink-0 font-mono text-[9px] uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">
          Testnet
        </span>
      )}
      {typeof validators === "number" && (
        <span className="hidden shrink-0 font-mono text-[10px] tabular-nums uppercase tracking-[0.12em] text-zinc-400 sm:block dark:text-zinc-500">
          {validators} validators
        </span>
      )}
      <span
        className={cn(
          "flex shrink-0 items-center gap-1.5 font-mono text-[10px] font-bold uppercase tracking-[0.14em]",
          chain.hasExplorer ? "text-zinc-900 dark:text-zinc-100" : "text-zinc-400 dark:text-zinc-500",
        )}
      >
        {chain.hasExplorer ? "Explorer" : "No explorer · stats"}
        <ArrowRight
          className={cn(
            "h-3.5 w-3.5 transition-transform",
            selected && "translate-x-0.5",
            chain.hasExplorer ? "text-[#E6212F]" : "text-zinc-300 dark:text-zinc-600",
          )}
        />
      </span>
    </button>
  );
}
