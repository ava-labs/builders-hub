"use client";

import { HashChip, Board, SpecLine, SpecSheet, UNIT } from "@/components/explorer-v2/ui";
import { formatNumber } from "@/components/explorer-v2/format";
import { TxAwaiting } from "@/components/explorer-v2/tx-awaiting";
import { formatEther } from "./format";
import type { PendingTx } from "./useRpcTx";

/* The EVM tx page's wait: the pool's copy of a tx waiting for its block,
   or a hash the node has not seen yet. */
export function EvmTxAwaiting({ hash, pending, base, symbol }: { hash: string; pending: PendingTx | null; base: string; symbol: string }) {
  return (
    <TxAwaiting
      hash={hash}
      stage={pending ? "pending" : "looking"}
      landed="In a block"
      copy={
        pending
          ? {
              title: "Waiting to be included in a block",
              body: "The network has this transaction and it is waiting for a block. This page fills in on its own the moment it executes.",
            }
          : {
              title: "Looking for this transaction",
              body: "Neither the node nor the indexer has it yet. A transaction sent a moment ago can take a few seconds to reach them, so this page keeps checking and fills in on its own.",
            }
      }
    >
      {pending && (
        <Board divide={false} className="px-5 md:px-6">
          <SpecSheet>
            <SpecLine label="From">
              <HashChip value={pending.from} href={`${base}/address/${pending.from}`} len={66} />
            </SpecLine>
            <SpecLine label="To">
              {pending.to ? <HashChip value={pending.to} href={`${base}/address/${pending.to}`} len={66} /> : "Contract creation"}
            </SpecLine>
            <SpecLine label="Value">
              <span className="font-mono tabular-nums">
                {formatEther(pending.value)} <span className={UNIT}>{symbol}</span>
              </span>
            </SpecLine>
            <SpecLine label="Nonce">{formatNumber(pending.nonce)}</SpecLine>
          </SpecSheet>
        </Board>
      )}
    </TxAwaiting>
  );
}
