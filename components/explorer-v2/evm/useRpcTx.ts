"use client";

import { useEffect, useState } from "react";
import type { TxDetail } from "@/lib/evm-explorer";
import { priceFloor } from "@/lib/evm-fee";
import { rpcBatch } from "./useHeadStream";

/* A transaction straight from the RPC, shaped like the indexer's TxDetail.
   The indexer trails the chain by seconds to a minute and the receipts
   stream links to a tx the second it executes, so the tx page needs a
   source that is never behind. Internal calls need a trace the public
   node does not serve; they arrive with the indexer copy when it lands. */

interface RpcTx {
  hash: string;
  blockNumber: string | null;
  blockHash: string | null;
  transactionIndex: string | null;
  from: string;
  to: string | null;
  value: string;
  nonce: string;
  gas: string;
  gasPrice?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
  input: string;
  type?: string;
}

interface RpcReceipt {
  status: string;
  gasUsed: string;
  effectiveGasPrice: string;
  contractAddress: string | null;
  logs: { logIndex: string; address: string; topics: string[]; data: string }[];
}

const hex = (v: string | undefined | null): number => (v ? parseInt(v, 16) : 0);

/** a tx the node holds but has not executed: broadcast, waiting for its block */
export interface PendingTx {
  hash: string;
  from: string;
  to: string | null;
  value: string;
  nonce: number;
}

/** the executed tx with its receipt and block time, or the pool's copy while it waits */
async function fetchRpcTx(
  rpcUrl: string,
  hash: string,
  signal: AbortSignal,
): Promise<{ tx: TxDetail | null; pending: PendingTx | null }> {
  const [tx, receipt] = await rpcBatch<RpcTx | RpcReceipt>(
    rpcUrl,
    [
      { method: "eth_getTransactionByHash", params: [hash] },
      { method: "eth_getTransactionReceipt", params: [hash] },
    ],
    signal,
  );
  const t = tx as RpcTx | null;
  const r = receipt as RpcReceipt | null;
  if (!t) return { tx: null, pending: null };
  if (!r || !t.blockNumber)
    return { tx: null, pending: { hash: t.hash, from: t.from, to: t.to, value: BigInt(t.value).toString(), nonce: hex(t.nonce) } };
  const [block] = await rpcBatch<{ timestamp: string; baseFeePerGas?: string; minPriceExponent?: string }>(
    rpcUrl,
    [{ method: "eth_getBlockByNumber", params: [t.blockNumber, false] }],
    signal,
  );
  const dynamic = t.maxFeePerGas !== undefined && t.maxPriorityFeePerGas !== undefined;
  const detail: TxDetail = {
    hash: t.hash,
    blockNumber: hex(t.blockNumber),
    blockHash: t.blockHash ?? "",
    timestamp: hex(block?.timestamp),
    txIndex: hex(t.transactionIndex),
    from: t.from,
    to: t.to ?? "",
    value: BigInt(t.value).toString(),
    nonce: hex(t.nonce),
    gasLimit: hex(t.gas),
    gasUsed: hex(r.gasUsed),
    gasPrice: BigInt(r.effectiveGasPrice).toString(),
    success: r.status === "0x1",
    type: hex(t.type),
    input: t.input,
    contractAddress: r.contractAddress ?? undefined,
    logs: r.logs.map((l) => ({ logIndex: hex(l.logIndex), address: l.address, topics: l.topics, data: l.data })),
    internalTxns: [],
    // a dynamic-fee tx's own gasPrice field is figured on the header's
    // worst-case base fee, so only its caps are the bid
    fees: {
      bid: dynamic
        ? { maxFeePerGas: BigInt(t.maxFeePerGas!), maxPriorityFeePerGas: BigInt(t.maxPriorityFeePerGas!) }
        : { gasPrice: BigInt(t.gasPrice ?? r.effectiveGasPrice) },
      paid: BigInt(r.effectiveGasPrice),
      bound: block?.baseFeePerGas ? BigInt(block.baseFeePerGas) : null,
      floor: block?.minPriceExponent ? priceFloor(BigInt(block.minPriceExponent)) : null,
    },
  };
  return { tx: detail, pending: null };
}

/** the signed tx's encoded size in bytes, read from its raw form. Neither
 *  the indexer nor eth_getTransactionByHash carries it. Asked once the tx
 *  is mined (`ready`); a node that refuses the method leaves it unknown. */
export function useTxSize(rpcUrl: string | undefined, hash: string, ready: boolean): number | null {
  const [size, setSize] = useState<number | null>(null);
  useEffect(() => {
    setSize(null);
    if (!rpcUrl || !ready || !/^0x[0-9a-fA-F]{64}$/.test(hash)) return;
    const controller = new AbortController();
    rpcBatch<string>(rpcUrl, [{ method: "eth_getRawTransactionByHash", params: [hash] }], AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]))
      .then(([raw]) => {
        if (!controller.signal.aborted && typeof raw === "string" && /^0x[0-9a-fA-F]+$/.test(raw)) setSize((raw.length - 2) / 2);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [rpcUrl, hash, ready]);
  return size;
}

// past the first window the hook keeps a slower eye out, so a page that
// opened before the tx reached the node turns into the tx on its own: a tx
// in the pool is watched to its block, a hash the node never saw for a while
const PENDING_MS = 10 * 60_000;
const WATCH_MS = 5 * 60_000;

export function useRpcTx(
  rpcUrl: string | undefined,
  hash: string,
  /** how long to keep asking quickly for a tx the node has not executed yet */
  waitMs = 20_000,
): { data: TxDetail | null; pending: PendingTx | null; loading: boolean; watching: boolean; stuck: boolean } {
  const [data, setData] = useState<TxDetail | null>(null);
  const [pending, setPending] = useState<PendingTx | null>(null);
  const [loading, setLoading] = useState(!!rpcUrl);
  const [watching, setWatching] = useState(false);
  // still in the pool when the watch ran out: the page stops saying it is on its way
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    setData(null);
    setPending(null);
    setWatching(false);
    setStuck(false);
    if (!rpcUrl || !/^0x[0-9a-fA-F]{64}$/.test(hash)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    const started = Date.now();
    let inPool = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const attempt = async () => {
      try {
        const got = await fetchRpcTx(rpcUrl, hash, AbortSignal.any([controller.signal, AbortSignal.timeout(8_000)]));
        if (controller.signal.aborted) return;
        if (got.tx) {
          setData(got.tx);
          setPending(null);
          setLoading(false);
          setWatching(false);
          return;
        }
        inPool = !!got.pending;
        setPending(got.pending);
      } catch {
        /* retry below */
      }
      if (controller.signal.aborted) return;
      const age = Date.now() - started;
      const fast = age < waitMs;
      if (!fast) setLoading(false);
      if (age < (inPool ? PENDING_MS : WATCH_MS)) {
        setWatching(!fast);
        timer = setTimeout(attempt, fast ? 1_000 : inPool ? 2_000 : 5_000);
      } else {
        setLoading(false);
        setWatching(false);
        setStuck(inPool);
        setPending(null);
      }
    };
    void attempt();

    return () => {
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [rpcUrl, hash, waitMs]);

  return { data, pending, loading, watching, stuck };
}
