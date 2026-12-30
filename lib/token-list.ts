"use client";

import { useEffect, useState } from "react";
import { getAddress } from "viem";

/* Token metadata on the client: the chain's Token List (via
   /api/token-list, cached a day) held once per session, plus the ERC-20
   decoding the explorer needs to read a transfer off calldata or a log.
   Logos fall back to the Trust Wallet assets repo, which is keyed by the
   checksummed address, when the list has none. */

export interface TokenInfo {
  symbol: string;
  name: string;
  decimals: number;
  logoURI: string | null;
}

export type TokenMap = Map<string, TokenInfo>;

const cache = new Map<string, TokenMap>();
/* what the hook gives until the list answers: an empty list is the answer of a chain that has none */
const NOT_LOADED: TokenMap = new Map();
const pending = new Map<string, Promise<TokenMap | null>>();
const LIST_RETRY_MS = 5_000;
const LIST_RETRY_MAX_MS = 2 * 60_000;

/** the chain's list, or null when it did not load */
async function loadTokenList(chainId: string): Promise<TokenMap | null> {
  const hit = cache.get(chainId);
  if (hit) return hit;
  let p = pending.get(chainId);
  if (!p) {
    p = fetch(`/api/token-list/${chainId}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body: { tokens?: Record<string, TokenInfo> } | null) => {
        if (!body) return null;
        const map: TokenMap = new Map(Object.entries(body.tokens ?? {}));
        cache.set(chainId, map);
        return map;
      })
      .catch(() => null)
      .finally(() => pending.delete(chainId));
    pending.set(chainId, p);
  }
  return p;
}

/** the chain's token map; empty until loaded, then stable for the session. A list that fails to load is asked again */
export function useTokenList(chainId: string | number | undefined): TokenMap {
  const key = chainId == null ? "" : String(chainId);
  const [map, setMap] = useState<TokenMap>(() => (key && cache.get(key)) || NOT_LOADED);
  useEffect(() => {
    if (!key) return;
    const hit = cache.get(key);
    if (hit) {
      setMap(hit);
      return;
    }
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const load = () =>
      void loadTokenList(key).then((m) => {
        if (!live) return;
        if (m) setMap(m);
        else timer = setTimeout(load, Math.min(LIST_RETRY_MS * 2 ** failures++, LIST_RETRY_MAX_MS));
      });
    load();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [key]);
  return map;
}

/** whether the hook's map is the chain's answer, not the empty map it holds until then */
export function listLoaded(map: TokenMap): boolean {
  return map !== NOT_LOADED;
}

/** Trust Wallet's per-address logo, for tokens the list does not carry */
export function trustWalletLogo(address: string, chainId: string | number): string | null {
  const slug: Record<string, string> = { "43114": "avalanchec" };
  const chain = slug[String(chainId)];
  if (!chain) return null;
  try {
    return `https://raw.githubusercontent.com/trustwallet/assets/master/blockchains/${chain}/assets/${getAddress(address)}/logo.png`;
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ */
/* ERC-20 decoding                                                     */

export const ERC20_TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";
const SEL_TRANSFER = "0xa9059cbb";
const SEL_TRANSFER_FROM = "0x23b872dd";

const word = (hex: string, i: number) => hex.slice(2 + i * 64, 2 + (i + 1) * 64);
const wordAddr = (w: string) => `0x${w.slice(24)}`;

/** transfer(to, amount) / transferFrom(from, to, amount) off calldata */
export function decodeErc20Call(input: string): { from?: string; to: string; amount: bigint } | null {
  if (!input || input.length < 10) return null;
  const sel = input.slice(0, 10).toLowerCase();
  const data = `0x${input.slice(10)}`;
  try {
    if (sel === SEL_TRANSFER && data.length >= 2 + 128) {
      return { to: wordAddr(word(data, 0)), amount: BigInt(`0x${word(data, 1)}`) };
    }
    if (sel === SEL_TRANSFER_FROM && data.length >= 2 + 192) {
      return { from: wordAddr(word(data, 0)), to: wordAddr(word(data, 1)), amount: BigInt(`0x${word(data, 2)}`) };
    }
  } catch {
    /* malformed calldata */
  }
  return null;
}

export interface Erc20TransferLog {
  token: string;
  from: string;
  to: string;
  amount: bigint;
  logIndex: number;
}

/** Transfer(from, to, value) events among a receipt's logs (ERC-20 only:
 *  three topics and 32 bytes of data; ERC-721 puts the id in a 4th topic) */
export function decodeTransferLogs(
  logs: { logIndex: number; address: string; topics: string[]; data: string }[],
): Erc20TransferLog[] {
  const out: Erc20TransferLog[] = [];
  for (const l of logs) {
    if ((l.topics[0] ?? "").toLowerCase() !== ERC20_TRANSFER_TOPIC || l.topics.length !== 3) continue;
    if (!l.data || l.data.length < 66) continue;
    try {
      out.push({
        token: l.address.toLowerCase(),
        from: wordAddr(l.topics[1].slice(2)),
        to: wordAddr(l.topics[2].slice(2)),
        amount: BigInt(l.data.slice(0, 66)),
        logIndex: l.logIndex,
      });
    } catch {
      /* skip */
    }
  }
  return out;
}

/** amount in token units, adaptive precision: "1,250,000", "100.00", "0.0042" */
export function formatTokenAmount(amount: bigint, decimals: number): string {
  const neg = amount < 0n;
  const abs = neg ? -amount : amount;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const v = Number(whole) + Number(frac) / Number(base);
  let text: string;
  if (v >= 1_000_000) text = v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  else if (v >= 1000) text = v.toLocaleString("en-US", { maximumFractionDigits: 2 });
  else if (v >= 1) text = v.toFixed(2);
  else if (v >= 0.0001) text = v.toFixed(4);
  else if (v > 0) text = "<0.0001";
  else text = "0";
  return neg ? `-${text}` : text;
}

/** the symbol an unlisted token declares, when it can stand as the unit of its amounts: short plain ASCII, and
 *  neither the chain's coin nor a listed token's symbol (a token that calls itself USDC is not USDC); else null */
export function declaredSymbol(symbol: string | undefined, listed: TokenMap, native: string): string | null {
  if (!symbol || !/^[A-Za-z0-9.$_+-]{1,16}$/.test(symbol)) return null;
  const s = symbol.toLowerCase();
  if (s === native.toLowerCase() || [...listed.values()].some((t) => t.symbol.toLowerCase() === s)) return null;
  return symbol;
}

/* Every C-Chain wallet is asked about these, whatever its transfers say. The
   index of moved tokens can be down, and wrapping AVAX emits no Transfer. */
const MAJORS = new Set(["USDT", "USDC", "USDC.E", "USDT.E", "WAVAX", "BTC.B", "WETH.E", "SAVAX", "JOE", "GMX", "QI", "PNG", "COQ", "GGP", "AUSD", "EURC", "DAI.E", "LINK.E", "AAVE.E", "WBTC.E"]);

/** the listed tokens an address is asked its balance of: the majors, and the ones among `moved` */
export function balanceCandidates(listed: TokenMap, moved: string[]): string[] {
  const set = new Set<string>();
  for (const a of moved) if (listed.has(a.toLowerCase())) set.add(a.toLowerCase());
  for (const [a, t] of listed) if (MAJORS.has(t.symbol.toUpperCase())) set.add(a);
  return [...set];
}

/* ------------------------------------------------------------------ */
/* Prices: DefiLlama by way of /api/token-price, batched per address set */

const priceCache = new Map<string, { at: number; usd: number | null }>();
const PRICE_TTL_MS = 60_000;
const PRICE_BATCH = 60;

/** USD per token for the given contracts; entries appear as they resolve */
export function useTokenPrices(chainId: string | number | undefined, addresses: string[]): Map<string, number> {
  const key = chainId == null ? "" : String(chainId);
  const wanted = [...new Set(addresses.map((a) => a.toLowerCase()).filter((a) => /^0x[0-9a-f]{40}$/.test(a)))].sort();
  const setKey = wanted.join(",");
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!key || !setKey) return;
    const now = Date.now();
    const missing = wanted.filter((a) => {
      const hit = priceCache.get(`${key}:${a}`);
      return !hit || now - hit.at > PRICE_TTL_MS;
    });
    if (!missing.length) return;
    let live = true;
    // the route prices this many addresses a request and drops the rest
    for (let i = 0; i < missing.length; i += PRICE_BATCH) {
      const chunk = missing.slice(i, i + PRICE_BATCH);
      fetch(`/api/token-price/${key}?addresses=${chunk.join(",")}`)
        .then((r) => (r.ok ? r.json() : { prices: {} }))
        .then((body: { prices?: Record<string, number> }) => {
          const at = Date.now();
          for (const a of chunk) priceCache.set(`${key}:${a}`, { at, usd: body.prices?.[a] ?? null });
          if (live) setTick((t) => t + 1);
        })
        .catch(() => {});
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, setKey]);

  const out = new Map<string, number>();
  for (const a of wanted) {
    const hit = priceCache.get(`${key}:${a}`);
    if (hit?.usd) out.set(a, hit.usd);
  }
  return out;
}

/** token amount × USD price → "$1,234.56"; undefined without a price */
export function usdOfToken(amount: bigint, decimals: number, usd: number | undefined): string | undefined {
  if (!usd) return undefined;
  const v = (Number(amount) / 10 ** decimals) * usd;
  if (!Number.isFinite(v) || v === 0) return undefined;
  if (v < 0.01) return "<$0.01";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** plain number of USD, for sums */
export function usdValue(amount: bigint, decimals: number, usd: number | undefined): number {
  if (!usd) return 0;
  const v = (Number(amount) / 10 ** decimals) * usd;
  return Number.isFinite(v) ? v : 0;
}

export function formatUsd(v: number): string {
  if (v >= 1_000_000_000) return `$${(v / 1_000_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}B`;
  if (v >= 1_000_000) return `$${(v / 1_000_000).toLocaleString("en-US", { maximumFractionDigits: 2 })}M`;
  if (v >= 1000) return `$${v.toLocaleString("en-US", { maximumFractionDigits: 0 })}`;
  if (v > 0 && v < 0.01) return "<$0.01";
  return `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** a unit price for display: "$11.03", "$0.0009", "<$0.0001"; never 1.39e-7 */
export function formatPriceUsd(p: number | undefined): string {
  if (p === undefined || !Number.isFinite(p)) return "—";
  if (p >= 1) return `$${p.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (p >= 0.01) return `$${p.toFixed(4)}`;
  if (p >= 0.0001) return `$${p.toFixed(6)}`;
  return "<$0.0001";
}

/* ------------------------------------------------------------------ */
/* Signatures: names for selectors and topics with no ABI behind them   */

export interface SignatureHit {
  name: string;
  verified: boolean;
}

const sigCache = new Map<string, SignatureHit | null>();

/** batched lookup of unknown 4-byte selectors and event topics against
 *  the Sourcify signature database, by way of /api/signatures */
export function useSignatures(selectors: string[], topics: string[]): { fn: Map<string, SignatureHit>; ev: Map<string, SignatureHit> } {
  const wantF = [...new Set(selectors.map((s) => s.toLowerCase()).filter((s) => /^0x[0-9a-f]{8}$/.test(s)))].sort();
  const wantE = [...new Set(topics.map((s) => s.toLowerCase()).filter((s) => /^0x[0-9a-f]{64}$/.test(s)))].sort();
  const key = `${wantF.join(",")}|${wantE.join(",")}`;
  const [, setTick] = useState(0);

  useEffect(() => {
    const needF = wantF.filter((s) => !sigCache.has(`f:${s}`));
    const needE = wantE.filter((s) => !sigCache.has(`e:${s}`));
    if (!needF.length && !needE.length) return;
    let live = true;
    const qs = new URLSearchParams();
    if (needF.length) qs.set("function", needF.join(","));
    if (needE.length) qs.set("event", needE.join(","));
    fetch(`/api/signatures?${qs}`)
      .then((r) => (r.ok ? r.json() : { function: {}, event: {} }))
      .then((body: { function: Record<string, SignatureHit | null>; event: Record<string, SignatureHit | null> }) => {
        for (const s of needF) sigCache.set(`f:${s}`, body.function?.[s] ?? null);
        for (const s of needE) sigCache.set(`e:${s}`, body.event?.[s] ?? null);
        if (live) setTick((t) => t + 1);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const fn = new Map<string, SignatureHit>();
  const ev = new Map<string, SignatureHit>();
  for (const s of wantF) {
    const h = sigCache.get(`f:${s}`);
    if (h) fn.set(s, h);
  }
  for (const s of wantE) {
    const h = sigCache.get(`e:${s}`);
    if (h) ev.set(s, h);
  }
  return { fn, ev };
}
