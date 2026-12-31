"use client";

import { useEffect, useRef, useState } from "react";
import { bidOf, priceFloor, type FeeBid } from "@/lib/evm-fee";

/* Head stream: the chain tip read straight from the RPC, once a second.
   The indexer feed (stats-api) lands seconds behind the chain and the
   live boards refresh from it every five. Post ACP-226 the C-Chain seals
   blocks under a second apart, so the tape and latest-blocks board read
   the header itself and move as the chain does.

   Under Continuous Execution (ACP-194) consensus accepts a block, the
   executor runs it (a receipt exists from that moment, within the same
   second on the C-Chain), and a later header's `settledHeight` settles
   it after the delay τ. The stream observes all three: headers for
   acceptance, receipts for execution (`streamTxs`, `executedHeight`),
   the tip's settledHeight for settlement. */

/* Chains running Continuous Execution (ACP-194, Helicon): C-Chain on
   Mainnet and Fuji. The live RPC path (head stream, receipts feed,
   lifecycle track, block settlement lookup) is enabled for these only. */
export const CONTINUOUS_EXECUTION_CHAINS = new Set(["43114", "43113"]);

/** headers n..n+span in one batch (the public node caps batches well under 80) */
export async function fetchHeaderRange(
  rpcUrl: string,
  from: number,
  count: number,
  signal: AbortSignal,
): Promise<(Head | null)[]> {
  const out = await rpcBatch<RpcHeader>(
    rpcUrl,
    Array.from({ length: count }, (_, i) => ({ method: "eth_getBlockByNumber", params: [blockTag(from + i), false] })),
    signal,
  );
  return out.map((h) => (h ? toHead(h) : null));
}

/** true once every tx in the block has a receipt (an empty block counts) */
export async function isExecuted(rpcUrl: string, n: number, signal: AbortSignal): Promise<boolean | null> {
  const [block] = await rpcBatch<RpcHeader>(rpcUrl, [{ method: "eth_getBlockByNumber", params: [blockTag(n), false] }], signal);
  if (!block) return null;
  const hashes = block.transactions as string[];
  if (!hashes.length) return true;
  const [r] = await rpcBatch<RpcReceipt>(rpcUrl, [{ method: "eth_getTransactionReceipt", params: [hashes[0]] }], signal);
  return !!r;
}

export interface Head {
  number: number;
  hash: string;
  /** `timestampMilliseconds` (ACP-226) when the header carries it,
   *  else `timestamp * 1000` */
  timestampMs: number;
  txCount: number;
  gasUsed: number;
  gasLimit: number;
  /** ACP-194: the newest block whose execution this block settles;
   *  null on chains without Continuous Execution */
  settledHeight: number | null;
  /** the header's baseFeePerGas: since Helicon the worst-case bound */
  bound: bigint | null;
  /** the validators' minimum base fee (ACP-283); null on headers without minPriceExponent */
  floor: bigint | null;
}

/** a transaction as it executes: the block's tx merged with its receipt */
export interface StreamTx {
  hash: string;
  blockNumber: number;
  txIndex: number;
  timestamp: number; // unix seconds
  from: string;
  to: string; // "" for contract creation
  value: string; // wei, decimal string
  methodId: string; // 4-byte selector, "" for plain transfers
  /** full calldata, so the boards can decode a token transfer's amount */
  input: string;
  success: boolean;
  feeWei: number;
  bid: FeeBid;
  /** the receipt's effectiveGasPrice */
  paid: bigint;
}

export interface HeadStream {
  /** tip-first, capped at `keep` */
  heads: Head[];
  tip: Head | null;
  /** executed transactions, newest block first; empty until receipts land */
  streamTxs: StreamTx[];
  /** every block at or below this height has receipts (execution is FIFO) */
  executedHeight: number | null;
  /** an RPC answered within the last two poll intervals */
  live: boolean;
}

interface RpcHeader {
  number: string;
  hash: string;
  timestamp: string;
  timestampMilliseconds?: string;
  transactions: string[] | RpcTx[];
  gasUsed: string;
  gasLimit: string;
  settledHeight?: string;
  baseFeePerGas?: string;
  minPriceExponent?: string;
}

interface RpcTx {
  hash: string;
  from: string;
  to: string | null;
  value: string;
  input: string;
  transactionIndex: string;
  gasPrice?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
}

interface RpcReceipt {
  transactionHash: string;
  status: string;
  gasUsed: string;
  effectiveGasPrice: string;
}

const hex = (v: string | undefined | null): number | null => (v ? parseInt(v, 16) : null);

function toHead(h: RpcHeader): Head {
  const ms = hex(h.timestampMilliseconds);
  return {
    number: hex(h.number) ?? 0,
    hash: h.hash,
    timestampMs: ms ?? (hex(h.timestamp) ?? 0) * 1000,
    txCount: h.transactions?.length ?? 0,
    gasUsed: hex(h.gasUsed) ?? 0,
    gasLimit: hex(h.gasLimit) ?? 0,
    settledHeight: hex(h.settledHeight),
    bound: h.baseFeePerGas ? BigInt(h.baseFeePerGas) : null,
    floor: h.minPriceExponent ? priceFloor(BigInt(h.minPriceExponent)) : null,
  };
}

/* one JSON-RPC batch, results returned in request order */
/* The public RPC answers HTTP 500 to a batch of more than about 50 calls,
   so a batch goes out in chunks of BATCH_MAX, in parallel. A full block
   carries 100+ transactions; one unchunked receipts batch for it failed
   the whole poll and froze the live boards for the length of the burst. */
const BATCH_MAX = 40;

/* An L1 whose public RPC refuses the browser (no CORS headers) is read
   through a same-origin relay instead: a stream registers the relay for its
   URL, and the first fetch that fails at the network level moves every
   later read of that URL there for the page's life */
const RELAYS = new Map<string, string>();
const MOVED = new Set<string>();

export async function rpcBatch<T>(
  rpcUrl: string,
  calls: { method: string; params: unknown[] }[],
  signal: AbortSignal,
  /** the errors that answer a call, read as null; any other then throws. Without it every error reads as null */
  answers?: RegExp,
): Promise<(T | null)[]> {
  if (calls.length > BATCH_MAX) {
    const parts: Promise<(T | null)[]>[] = [];
    for (let i = 0; i < calls.length; i += BATCH_MAX) parts.push(rpcBatch<T>(rpcUrl, calls.slice(i, i + BATCH_MAX), signal, answers));
    return (await Promise.all(parts)).flat();
  }
  const body = JSON.stringify(calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c })));
  const post = (url: string) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal });
  const relay = RELAYS.get(rpcUrl);
  let res: Response;
  if (relay && MOVED.has(rpcUrl)) res = await post(relay);
  else {
    try {
      res = await post(rpcUrl);
    } catch (e) {
      // a CORS refusal or a dead host throws a TypeError; an abort does not
      if (!relay || !(e instanceof TypeError)) throw e;
      MOVED.add(rpcUrl);
      res = await post(relay);
    }
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const out = (await res.json()) as { id: number; result?: T | null; error?: { message?: string } }[];
  const failed = answers && out.find((r) => r.error && !answers.test(r.error.message ?? ""));
  if (failed) throw new Error(failed.error?.message ?? "RPC error");
  const byId = new Map(out.map((r) => [r.id, r.result ?? null]));
  return calls.map((_, id) => byId.get(id) ?? null);
}

const blockTag = (n: number) => `0x${n.toString(16)}`;

/** a block's transactions merged with their receipts; null while any
 *  receipt is still missing, which means the executor has not reached
 *  the block yet (or this node lags its peers) */
async function fetchExecutedTxs(rpcUrl: string, n: number, signal: AbortSignal): Promise<StreamTx[] | null> {
  const [block] = await rpcBatch<RpcHeader>(rpcUrl, [{ method: "eth_getBlockByNumber", params: [blockTag(n), true] }], signal);
  if (!block) return null;
  const txs = (block.transactions as RpcTx[]).filter((t) => typeof t === "object");
  if (!txs.length) return [];
  const receipts = await rpcBatch<RpcReceipt>(
    rpcUrl,
    txs.map((t) => ({ method: "eth_getTransactionReceipt", params: [t.hash] })),
    signal,
  );
  if (receipts.some((r) => !r)) return null;
  const ts = hex(block.timestamp) ?? 0;
  return txs.map((t, i) => {
    const r = receipts[i]!;
    const paid = BigInt(r.effectiveGasPrice);
    return {
      hash: t.hash,
      blockNumber: n,
      txIndex: hex(t.transactionIndex) ?? 0,
      timestamp: ts,
      from: t.from,
      to: t.to ?? "",
      value: BigInt(t.value).toString(),
      methodId: t.input && t.input.length >= 10 ? t.input.slice(0, 10).toLowerCase() : "",
      input: t.input ?? "0x",
      success: r.status === "0x1",
      feeWei: Number(BigInt(r.gasUsed) * paid),
      bid: bidOf(t, paid),
      paid,
    };
  });
}

const EMPTY: HeadStream = { heads: [], tip: null, streamTxs: [], executedHeight: null, live: false };

/* What a stream leaves behind, by RPC: a page of the same chain opened
   within MEMORY_MS (the next tab, the back button) starts from it and
   polls on from there, so its lists and traces open full. Heads join the
   older ones where the two runs meet; receipts come from the last page
   that kept them. */
const MEMORY_MS = 20_000;
const MEMORY_HEADS = 100;
interface Left {
  heads: Head[];
  headsAt: number;
  txs: StreamTx[];
  done: number[];
  executedHeight: number | null;
  txsAt: number;
}
const LEFT = new Map<string, Left>();

function leave(rpcUrl: string, heads: Head[], txs: StreamTx[] | null, done: Set<number>, executedHeight: number | null) {
  const was = LEFT.get(rpcUrl);
  const now = Date.now();
  const last = heads[heads.length - 1];
  const before = was && now - was.headsAt < MEMORY_MS && last ? was.heads.filter((h) => h.number < last.number) : [];
  const joined = before.length && before[0].number === last!.number - 1 ? [...heads, ...before] : heads;
  LEFT.set(rpcUrl, {
    heads: joined.slice(0, MEMORY_HEADS),
    headsAt: now,
    ...(txs ? { txs, done: [...done], executedHeight, txsAt: now } : was ? { txs: was.txs, done: was.done, executedHeight: was.executedHeight, txsAt: was.txsAt } : { txs: [], done: [], executedHeight: null, txsAt: 0 }),
  });
}

/** the stream left for this RPC a moment ago, cut to what the page keeps */
function recallStream(rpcUrl: string | undefined, keep: number, keepTxs: number) {
  const was = rpcUrl ? LEFT.get(rpcUrl) : undefined;
  const now = Date.now();
  if (!was || now - was.headsAt >= MEMORY_MS) return null;
  const withTxs = keepTxs > 0 && now - was.txsAt < MEMORY_MS;
  return {
    heads: was.heads.slice(0, keep),
    txs: withTxs ? was.txs.slice(0, keepTxs) : [],
    done: withTxs ? was.done : [],
    executedHeight: withTxs ? was.executedHeight : null,
  };
}

export function useHeadStream(
  rpcUrl: string | undefined,
  opts?: {
    /** poll period; the C-Chain seals blocks about this often */
    intervalMs?: number;
    /** how many heads to retain for cadence math and the tape */
    keep?: number;
    /** heads to backfill on first contact; the whole kept window unless
     *  set, so every trace and list drawn from the heads opens full */
    seed?: number;
    /** executed transactions to retain for the receipts feed */
    keepTxs?: number;
    /** blocks whose receipts one poll pulls once the feed has opened */
    pull?: number;
    /** a same-origin relay for an RPC that refuses the browser: reads move there after a network-level failure */
    relay?: string;
  },
): HeadStream {
  const intervalMs = opts?.intervalMs ?? 1_000;
  const keep = opts?.keep ?? 64;
  const seed = opts?.seed ?? keep;
  const keepTxs = opts?.keepTxs ?? 48;
  const pull = opts?.pull ?? 3;
  const [stream, setStream] = useState<HeadStream>(() => {
    const was = recallStream(rpcUrl, keep, keepTxs);
    return was ? { heads: was.heads, tip: was.heads[0] ?? null, streamTxs: was.txs, executedHeight: was.executedHeight, live: false } : EMPTY;
  });
  const headsRef = useRef<Head[]>([]);
  const txsRef = useRef<StreamTx[]>([]);
  // blocks whose receipts have been pulled; the feed never re-fetches
  const executedDone = useRef(new Set<number>());
  const executedHeightRef = useRef<number | null>(null);

  const relay = opts?.relay;
  useEffect(() => {
    if (!rpcUrl) {
      setStream(EMPTY);
      return;
    }
    if (relay && relay !== rpcUrl) RELAYS.set(rpcUrl, relay);
    const was = recallStream(rpcUrl, keep, keepTxs);
    headsRef.current = was?.heads ?? [];
    txsRef.current = was?.txs ?? [];
    executedDone.current = new Set(was?.done);
    executedHeightRef.current = was?.executedHeight ?? null;
    setStream(was ? { heads: headsRef.current, tip: headsRef.current[0] ?? null, streamTxs: txsRef.current, executedHeight: executedHeightRef.current, live: false } : EMPTY);
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastOk = 0;
    let inFlight = false;

    const signal = () => AbortSignal.any([controller.signal, AbortSignal.timeout(intervalMs * 4)]);

    const publish = () => {
      const heads = headsRef.current;
      setStream({
        heads,
        tip: heads[0] ?? null,
        streamTxs: txsRef.current,
        executedHeight: executedHeightRef.current,
        live: true,
      });
      leave(rpcUrl, heads, keepTxs > 0 ? txsRef.current : null, executedDone.current, executedHeightRef.current);
    };

    const mergeHeads = (incoming: Head[]) => {
      const byNumber = new Map<number, Head>();
      for (const h of headsRef.current) byNumber.set(h.number, h);
      for (const h of incoming) byNumber.set(h.number, h);
      headsRef.current = [...byNumber.values()].sort((a, b) => b.number - a.number).slice(0, keep);
    };

    /* Execution: every head not yet pulled gives up its receipts. A fresh
       page seeds from the three newest heads so the feed opens populated;
       after that the newest unseen heads go first, `pull` per poll. A block
       whose receipts are not all there yet is left for the next poll. */
    const pullExecuted = async () => {
      // a caller that keeps no transactions (the blocks tab) skips the
      // receipts round trips entirely
      if (keepTxs === 0) return;
      // only the frontier matters: blocks beneath the executed height are
      // proven executed by FIFO order and need no receipts of their own
      const frontier = (executedHeightRef.current ?? headsRef.current[0]?.number ?? 0) - 2;
      const want = headsRef.current
        .filter((h) => h.number >= frontier && !executedDone.current.has(h.number))
        .slice(0, executedDone.current.size ? pull : 3)
        .map((h) => h.number);
      if (!want.length) return;
      // one block's failed pull leaves it for the next poll; it never fails the others
      const results = await Promise.all(want.map((n) => fetchExecutedTxs(rpcUrl, n, signal()).catch(() => null)));
      const incoming: StreamTx[] = [];
      results.forEach((txs, i) => {
        if (txs === null) return;
        executedDone.current.add(want[i]);
        incoming.push(...txs);
      });
      // execution is FIFO: the newest block with receipts proves every
      // block beneath it executed, empty blocks included
      const top = Math.max(...executedDone.current);
      if (Number.isFinite(top)) executedHeightRef.current = top;
      if (!incoming.length) return;
      const seen = new Set(txsRef.current.map((t) => t.hash));
      const merged = [...incoming.filter((t) => !seen.has(t.hash)), ...txsRef.current];
      // newest execution first: block descending, then index ascending
      merged.sort((a, b) => b.blockNumber - a.blockNumber || a.txIndex - b.txIndex);
      txsRef.current = merged.slice(0, keepTxs);
      // heads older than the retained window need no bookkeeping
      const floor = headsRef.current[headsRef.current.length - 1]?.number ?? 0;
      for (const n of executedDone.current) if (n < floor) executedDone.current.delete(n);
    };

    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const [latest] = await rpcBatch<RpcHeader>(rpcUrl, [{ method: "eth_getBlockByNumber", params: ["latest", false] }], signal());
        if (latest) {
          const tip = toHead(latest);
          // keep the retained window contiguous: a fresh page backfills
          // all `seed` heads in its first read, so a list opens full; after
          // that, any height still absent is asked for again, a dozen a
          // poll. The public RPC is load-balanced and a node one block
          // behind answers null for a height its peers already serve, so a
          // hole is not final until a later poll fills it.
          const have = new Set(headsRef.current.map((h) => h.number));
          const floor = have.size ? tip.number - keep + 1 : tip.number - seed + 1;
          // a page opened from memory fills the blocks since in its first read too
          const cap = have.size ? Math.max(12, tip.number - (headsRef.current[0]?.number ?? tip.number)) : seed;
          const missing: number[] = [];
          for (let n = tip.number - 1; n >= floor && missing.length < cap; n--) {
            if (!have.has(n)) missing.push(n);
          }
          const filled = missing.length
            ? await rpcBatch<RpcHeader>(rpcUrl, missing.map((n) => ({ method: "eth_getBlockByNumber", params: [blockTag(n), false] })), signal())
            : [];
          mergeHeads([tip, ...filled.filter((h): h is RpcHeader => !!h).map(toHead)]);
          // heads show first: the receipts are a second, slower read and a
          // failure there must never hold a sealed block off the page
          publish();
          lastOk = Date.now();
          try {
            await pullExecuted();
            publish();
          } catch {
            /* the transactions feed catches up on a later poll */
          }
        }
      } catch {
        // the last heads stand; flag the stream stale after two misses
        if (Date.now() - lastOk > intervalMs * 2) setStream((s) => (s.live ? { ...s, live: false } : s));
      }
      inFlight = false;
      if (!controller.signal.aborted) schedule();
    };

    const schedule = () => {
      timer = setTimeout(() => {
        if (document.visibilityState === "hidden") schedule();
        else void poll();
      }, intervalMs);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible" && !controller.signal.aborted) {
        if (timer) clearTimeout(timer);
        void poll();
      }
    };
    document.addEventListener("visibilitychange", onVisible);
    void poll();

    return () => {
      controller.abort();
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
    };
  }, [rpcUrl, relay, intervalMs, keep, seed, keepTxs, pull]);

  return stream;
}

/* ------------------------------------------------------------------ */
/* Cadence: what the last minute of heads says about the chain's pace */

export interface Cadence {
  /** mean gap between consecutive blocks */
  intervalMs: number | null;
  blocksPerMin: number | null;
  tps: number | null;
  /** heads the figures were read from */
  n: number;
  /** the window actually spanned, ms */
  spanMs: number;
}

export function cadence(heads: Head[], windowMs = 60_000): Cadence {
  if (heads.length < 2) return { intervalMs: null, blocksPerMin: null, tps: null, n: heads.length, spanMs: 0 };
  const tip = heads[0].timestampMs;
  const inWindow = heads.filter((h) => tip - h.timestampMs <= windowMs);
  const window = inWindow.length >= 2 ? inWindow : heads.slice(0, 2);
  const spanMs = window[0].timestampMs - window[window.length - 1].timestampMs;
  if (spanMs <= 0) return { intervalMs: null, blocksPerMin: null, tps: null, n: window.length, spanMs: 0 };
  // the oldest head opens the span; its txs landed before it
  const txs = window.slice(0, -1).reduce((acc, h) => acc + h.txCount, 0);
  return {
    intervalMs: spanMs / (window.length - 1),
    blocksPerMin: ((window.length - 1) / spanMs) * 60_000,
    tps: (txs / spanMs) * 1000,
    n: window.length,
    spanMs,
  };
}
