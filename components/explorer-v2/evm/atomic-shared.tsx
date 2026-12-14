"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { chainOfId, crossChainTxUrl } from "@/lib/crosschain-links";

export interface AtomicTxRow {
  txHash: string;
  txType: string;
  blockNumber: number;
  timestamp: number;
  sourceChain?: string;
  destinationChain?: string;
  evmAddresses: string[];
  amounts: string[];
  assetIds: string[];
}

export interface LineageHop {
  chain: string;
  txHash: string;
  timestamp: number;
  blockNumber: number;
}

export type Claim = LineageHop | null;

export const AVAX_IDS = new Set([
  "FvwEAhmxKfeiG8SnEvq42hc6whRyY3EFYAvebMqDNDGCgxN5Z",
  "U8iRqJoiJm8xZHAacmvYyZVwqQx6uDNtQeP3CQ6fcgQk3JqnK",
]);

const trunc = (s: string, n = 16) => (s.length <= n ? s : `${s.slice(0, n)}…`);

/** nAVAX → AVAX with the ledger's precision: two places when it is money, four when small, a floor for dust */
export function avaxAmount(nano: string): string {
  const v = Number(nano) / 1e9;
  if (v === 0) return "0";
  if (v >= 1000) return v.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (v >= 1) return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (v >= 0.0001) return v.toFixed(4);
  return "<0.0001";
}

export const sumNano = (amounts: string[]) => amounts.reduce((a, b) => String(BigInt(a) + BigInt(b)), "0");

export function chainName(c?: string): string {
  if (!c) return "?";
  // the API returns blockchain ids: name the Primary Network's on every network
  return chainOfId(c) ?? trunc(c, 10);
}

/** the lane a transfer travels: source → destination, the C-Chain named as itself */
export function lane(t: { txType: string; sourceChain?: string; destinationChain?: string }): { from: string; to: string } {
  return t.txType === "ImportTx"
    ? { from: chainName(t.sourceChain), to: "C-Chain" }
    : { from: "C-Chain", to: chainName(t.destinationChain) };
}

/** "3m 32s": the crossing time between an export and its claim */
export function span(secs: number): string {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d`;
}

/** An export's claim state, read from its detail: the list feed carries no
 *  lineage. undefined while it loads, null while the UTXO sits unclaimed in
 *  shared memory. Imports need no lookup: the import IS the claim. */
export function useClaims(network: string, rows: AtomicTxRow[]): Map<string, Claim> {
  const [claims, setClaims] = useState<Map<string, Claim>>(new Map());
  const asked = useRef(new Set<string>());
  const want = rows.filter((t) => t.txType === "ExportTx" && !asked.current.has(t.txHash)).map((t) => t.txHash);
  const key = want.join(",");
  useEffect(() => {
    if (!key) return;
    const hashes = key.split(",");
    hashes.forEach((h) => asked.current.add(h));
    for (const h of hashes) {
      fetch(`/api/catomic/${network}/atomic-tx/${h}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { exportedUtxos?: { claimedBy?: LineageHop }[] } | null) => {
          if (!d) return;
          const hop = (d.exportedUtxos ?? []).find((u) => u.claimedBy)?.claimedBy ?? null;
          setClaims((m) => new Map(m).set(h, hop));
        })
        .catch(() => {});
    }
  }, [network, key]);
  return claims;
}

/** where the transfer stands: an import is done on arrival; an export is
 *  done once the destination chain imports its UTXO */
export function AtomicStatus({ network, t, claim }: { network: string; t: AtomicTxRow; claim: Claim | undefined }) {
  if (t.txType === "ImportTx") return <StatusMark tone="done" label="imported" />;
  if (claim === undefined) return <span className="h-3 w-16 animate-pulse bg-zinc-100 dark:bg-zinc-900" />;
  if (claim === null) return <StatusMark tone="open" label="in shared memory" title="exported, not yet imported on the destination chain" />;
  const href = crossChainTxUrl(network, claim.chain, claim.txHash);
  const label = `claimed · ${span(claim.timestamp - t.timestamp)}`;
  const title = `imported on ${claim.chain} ${span(claim.timestamp - t.timestamp)} after the export`;
  if (href) {
    return (
      <Link
        href={href}
        title={title}
        onClick={(e) => e.stopPropagation()}
        className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-zinc-600 transition-colors hover:text-[#E6212F] dark:text-zinc-300 dark:hover:text-[#E6212F]"
      >
        <span aria-hidden className="size-1.5 shrink-0 bg-zinc-900 dark:bg-zinc-100" />
        <span className="truncate underline decoration-zinc-300 underline-offset-2 dark:decoration-zinc-700">{label}</span>
      </Link>
    );
  }
  return <StatusMark tone="done" label={label} title={title} />;
}

function StatusMark({ tone, label, title }: { tone: "done" | "open"; label: string; title?: string }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 font-mono text-[11px] text-zinc-600 dark:text-zinc-300" title={title}>
      <span
        aria-hidden
        className={cn("size-1.5 shrink-0", tone === "done" ? "bg-zinc-900 dark:bg-zinc-100" : "border border-zinc-400 dark:border-zinc-500")}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}
