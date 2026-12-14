"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";
import { Board, CellLabel, EmptyRow, HEAD, HashChip, INK, LoadMore, MUTED, ROW, RowDoor, RowSkeleton, TxTypePill } from "@/components/explorer-v2/ui";
import { ageShort, formatNumber, formatTime } from "@/components/explorer-v2/format";
import { usdOfWei } from "./hooks";
import { FeedDown } from "./bits";
import { AtomicStatus, type AtomicTxRow, avaxAmount, lane, sumNano, useClaims } from "./atomic-shared";

const PAGE_SIZE = 25;

interface AtomicPageResponse {
  atomicTransactions: AtomicTxRow[];
  nextBefore?: number;
}

export function AddressAtomicTable({
  network,
  addr,
  base,
  usd,
}: {
  network: string;
  addr: string;
  base: string;
  usd: number | null;
}) {
  const me = addr.toLowerCase();
  const [rows, setRows] = useState<AtomicTxRow[]>([]);
  const [before, setBefore] = useState("");
  const [nextBefore, setNextBefore] = useState<number | undefined>(undefined);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    setRows([]);
    setBefore("");
    setNextBefore(undefined);
    setDone(false);
    setLoading(true);
    setLoadingMore(false);
    setError(null);
  }, [network, me]);

  useEffect(() => {
    const controller = new AbortController();
    const isFirstPage = before === "";
    if (isFirstPage) setLoading(true);
    else setLoadingMore(true);
    setError(null);

    const url = `/api/catomic/${network}/atomic-txs?limit=${PAGE_SIZE}&address=${me}${before ? `&before=${before}` : ""}`;
    fetch(url, { signal: controller.signal })
      .then((r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return r.json() as Promise<AtomicPageResponse>;
      })
      .then((data) => {
        const incoming = data.atomicTransactions ?? [];
        setRows((prev) => (isFirstPage ? incoming : [...prev, ...incoming]));
        setNextBefore(data.nextBefore);
        setDone(!data.nextBefore);
        setLoading(false);
        setLoadingMore(false);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : "failed to load");
        setLoading(false);
        setLoadingMore(false);
      });

    return () => controller.abort();
  }, [network, me, before, attempt]);

  const claims = useClaims(network, rows);
  const cols = "md:grid-cols-[minmax(0,11rem)_5rem_minmax(0,10.5rem)_6.5rem_minmax(0,11rem)_minmax(0,1fr)_3.5rem]";

  return (
    <div className="flex flex-col gap-4">
      <Board>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-5 py-3 font-mono text-[12px] text-zinc-500 md:px-6 dark:text-zinc-400">
          <span>
            {rows.length === 0 ? (
              loading ? (
                "Loading atomic transactions…"
              ) : (
                "No atomic transactions"
              )
            ) : (
              <>
                <span className={INK}>{formatNumber(rows.length)}</span>{" "}
                {rows.length === 1 ? "atomic transaction" : "atomic transactions"}
                {!done ? "+" : ""}
              </>
            )}
          </span>
          <Link
            href={`${base}/txs/atomic?address=${me}`}
            className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 transition-colors hover:text-[#E6212F] dark:text-zinc-500"
          >
            Full atomic view →
          </Link>
        </div>
        <div className={cn(HEAD, cols)}>
          <span>Tx ID</span>
          <span>Direction</span>
          <span>Route</span>
          <span>Block</span>
          <span className="text-right">Amount</span>
          <span>Status</span>
          <span className="text-right">Age</span>
        </div>
        {rows.length === 0 &&
          (error && !loading ? (
            <FeedDown compact onRetry={() => setAttempt((n) => n + 1)} />
          ) : loading ? (
            <RowSkeleton n={8} />
          ) : (
            <EmptyRow>This address has no atomic transactions.</EmptyRow>
          ))}
        {rows.map((t) => {
          const l = lane(t);
          const isImport = t.txType === "ImportTx";
          const total = sumNano(t.amounts);
          const dollars = usdOfWei(BigInt(total) * BigInt(1e9), usd);
          return (
            <RowDoor key={t.txHash} href={`${base}/atomic-tx/${t.txHash}`} className={cn(ROW, cols)}>
              <HashChip value={t.txHash} href={`${base}/atomic-tx/${t.txHash}`} len={10} />
              <span className="justify-self-end md:justify-self-start">
                <TxTypePill type={t.txType} label={isImport ? "Import" : "Export"} />
              </span>
              <span className="flex min-w-0 items-center gap-2 font-mono text-[12px] text-zinc-500 dark:text-zinc-400">
                <span className={cn("shrink-0", l.from === "C-Chain" && "text-zinc-900 dark:text-zinc-50")}>{l.from}</span>
                <span className="shrink-0 text-zinc-300 dark:text-zinc-700">→</span>
                <span className={cn("shrink-0", l.to === "C-Chain" && "text-zinc-900 dark:text-zinc-50")}>{l.to}</span>
              </span>
              <span className="font-mono text-[12px] tabular-nums">
                <CellLabel>Block</CellLabel>
                <Link
                  href={`${base}/block/${t.blockNumber}`}
                  onClick={(e) => e.stopPropagation()}
                  className="text-zinc-500 transition-colors hover:text-[#E6212F] dark:text-zinc-400"
                >
                  #{formatNumber(t.blockNumber)}
                </Link>
              </span>
              <span className="min-w-0 truncate font-mono text-[12.5px] tabular-nums md:text-right">
                <CellLabel>Amount</CellLabel>
                {t.amounts.length ? (
                  <span className="text-zinc-900 dark:text-zinc-50" title={`${BigInt(total).toLocaleString("en-US")} nAVAX`}>
                    {avaxAmount(total)} <span className="text-[11px] text-zinc-400 dark:text-zinc-500">AVAX</span>
                    {dollars && !dollars.startsWith("<") && (
                      <span className="ml-2 hidden text-[11px] text-zinc-400 md:inline dark:text-zinc-500">{dollars}</span>
                    )}
                  </span>
                ) : (
                  <span className="text-zinc-300 dark:text-zinc-700">—</span>
                )}
              </span>
              <span className="flex min-w-0 flex-col md:flex-row md:items-center">
                <CellLabel>Status</CellLabel>
                <AtomicStatus network={network} t={t} claim={claims.get(t.txHash)} />
              </span>
              <span className={cn(MUTED, "col-span-2 md:col-span-1 md:text-right")} title={formatTime(t.timestamp)}>
                <CellLabel>Age</CellLabel>
                {ageShort(t.timestamp)}
              </span>
            </RowDoor>
          );
        })}
        <div className="px-5 py-2.5 font-mono text-[10px] text-zinc-400 md:px-6 dark:text-zinc-500">
          Imports and exports between the C-Chain and the P-Chain or X-Chain through shared memory.
        </div>
      </Board>
      {!done && rows.length > 0 && nextBefore !== undefined && (
        <LoadMore
          onClick={() => setBefore(String(nextBefore))}
          disabled={loadingMore}
        />
      )}
    </div>
  );
}
