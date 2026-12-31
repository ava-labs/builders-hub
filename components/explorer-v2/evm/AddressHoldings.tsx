"use client";

import { useMemo } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";
import { EmptyRow } from "@/components/explorer-v2/ui";
import { truncate } from "@/components/explorer-v2/format";
import { TokenLogo } from "./TokenMark";
import { useAddressBalances, useUnlistedTokenMeta } from "./useErc20";
import { declaredSymbol, formatTokenAmount, type TokenMap } from "@/lib/token-list";

export function HoldingRow({ mark, balance, symbol, price, value, href }: { mark: React.ReactNode; balance: string; symbol: string; price: string; value: string; href?: string }) {
  const cls = "grid grid-cols-2 items-center gap-x-4 gap-y-1 px-5 py-2.5 md:h-11 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_8rem_10rem] md:py-0 md:px-6";
  const inner = (
    <>
      <span className="min-w-0 font-mono text-[12.5px]">{mark}</span>
      {/* a contract can claim a balance of 78 digits: it wraps in its own column, and never runs under Price or Value */}
      <span className="min-w-0 font-mono text-[12.5px] tabular-nums text-zinc-900 [overflow-wrap:anywhere] md:text-right dark:text-zinc-50">
        {balance} <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{symbol}</span>
      </span>
      <span className="font-mono text-[12px] tabular-nums text-zinc-500 md:text-right dark:text-zinc-400">{price}</span>
      <span className={cn("font-mono text-[12.5px] tabular-nums md:text-right", value === "—" ? "text-zinc-400 dark:text-zinc-600" : "text-zinc-900 dark:text-zinc-50")}>{value}</span>
    </>
  );
  return href ? (
    <Link href={href} className={cn(cls, "transition-colors hover:bg-zinc-50 dark:hover:bg-zinc-900")}>
      {inner}
    </Link>
  ) : (
    <div className={cls}>{inner}</div>
  );
}

/* a stable empty set: names are asked for once, when every balance is in */
const NONE: string[] = [];

/* the balances asked for: an address can have moved thousands of airdropped tokens */
export const UNLISTED_MAX = 500;

/** The tokens an address holds that are not on the Token List, under the listed ones. ClickHouse knows which tokens an
 *  address moved, not which are genuine, and most of these are airdropped spam. So a row has no dollar value, counts in
 *  no total, and always shows its contract: any contract can take any name, and declaredSymbol stops only the tricks. */
export function UnlistedHoldings({
  rpcUrl,
  addr,
  base,
  native,
  listed,
  tokens,
  empty,
  show,
}: {
  rpcUrl: string | undefined;
  addr: string;
  base: string;
  native: string;
  listed: TokenMap;
  /** the tokens to ask about, the most recently moved first */
  tokens: string[];
  /** what a chain with no list says when none of them is held */
  empty: string;
  show: boolean;
}) {
  // some indexed L1s have no public RPC: nothing can be asked there
  const asked = useMemo(() => (rpcUrl ? tokens.slice(0, UNLISTED_MAX) : []), [rpcUrl, tokens]);
  const { balances, ready, unread } = useAddressBalances(rpcUrl, asked.length ? addr : undefined, asked);
  const held = useMemo(() => asked.filter((a) => balances.has(a)), [asked, balances]);
  const meta = useUnlistedTokenMeta(rpcUrl, ready ? held : NONE);
  const rows = useMemo(
    () => held.map((a) => ({ address: a, amount: balances.get(a)!, meta: meta.get(a), name: declaredSymbol(meta.get(a)?.symbol, listed, native) })).sort((a, b) => Number(!a.name) - Number(!b.name)),
    [held, balances, meta, listed, native],
  );
  if (!show || !asked.length) return null;
  if (ready && !rows.length && !unread) return listed.size > 0 ? null : <EmptyRow>{empty}</EmptyRow>;
  return (
    <>
      <div className="px-5 py-2 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 md:px-6 dark:text-zinc-500">
        {listed.size > 0 ? "Not on the Token List" : "Token names are not checked"}
        {ready ? ` · ${rows.length}` : ""}
        {unread > 0 && ` · ${unread} could not be read`}
      </div>
      {!ready && <EmptyRow>Loading…</EmptyRow>}
      {rows.map((r) => (
        <HoldingRow
          key={r.address}
          href={`${base}/address/${r.address}`}
          mark={
            <span className="flex items-center gap-2 text-zinc-500 dark:text-zinc-400" title={listed.size > 0 ? `${r.address} · not on the token list` : r.address}>
              {/* no chain, so no logo is asked for: Trust Wallet has none for these, and each miss is a request */}
              <TokenLogo address={r.address} chainId="" size={16} />
              {r.name && <span className="truncate">{r.name}</span>}
              <span className={cn("truncate", r.name && "text-zinc-400 dark:text-zinc-500")}>{truncate(r.address, 6)}</span>
            </span>
          }
          balance={r.meta === undefined ? "…" : r.meta ? formatTokenAmount(r.amount, r.meta.decimals) : r.amount.toLocaleString("en-US")}
          symbol={r.meta === null ? "raw" : (r.name ?? "")}
          price="—"
          value="—"
        />
      ))}
    </>
  );
}
