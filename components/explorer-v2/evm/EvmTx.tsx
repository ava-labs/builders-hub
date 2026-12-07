"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowRight, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { EvmShell } from "@/components/explorer-v2/EvmShell";
import { Board, CellLabel, HashChip, SectionHeader, SpecLine, SpecSheet, SubjectHeadline, HEAD, ROW, UNIT } from "@/components/explorer-v2/ui";
import { ByteSize, NotFound, RailRow } from "@/components/explorer-v2/detail-parts";
import { formatNumber, formatTime, timeAgo, truncate, unitParts } from "@/components/explorer-v2/format";
import { formatEther, formatFeeAmount, formatNano } from "./format";
import { FeedDown } from "./bits";
import { CopyButton } from "@/components/explorer/DetailRow";
import { useEvmData, usePrice, usdOfWei } from "./hooks";
import { PhaseTrack } from "./LiveBoards";
import { useBlockLifecycle } from "./useBlockLifecycle";
import { useRpcTx, useTxSize } from "./useRpcTx";
import { EvmTxAwaiting } from "./TxAwaiting";
import { IndexingMark } from "@/components/explorer-v2/tx-awaiting";
import { EvmTrace } from "./EvmTrace";
import { useTrace } from "./useTrace";
import { CONTINUOUS_EXECUTION_CHAINS } from "./useHeadStream";
import { useVerifiedContracts, functionNameFromAbi, decodeEventWithAbi, decodeFunctionWithAbi } from "@/lib/sourcify-client";
import { getEventByTopic, getFunctionBySelector } from "@/abi/event-signatures.generated";
import { flatten } from "@/lib/trace";
import { storyOf } from "@/lib/tx-story";
import { precompileActs } from "@/lib/precompiles";
import { EvmTxStory } from "./EvmTxStory";
import { PrecompileArgs, TxLogs } from "./TxLogs";
import { useChainContext } from "@/app/(home)/explorer/[network]/[chain]/layout.client";
import { knownAddress, type TxDetail } from "@/lib/evm-explorer";
import { useTokenList, decodeErc20Call, decodeTransferLogs, formatTokenAmount, useSignatures } from "@/lib/token-list";
import { TokenLogo, TokenMark } from "./TokenMark";
import { ICM_EVENT_BY_TOPIC, ICM_STATUS_LABEL, TELEPORTER_ADDRESS, type IcmMessage } from "@/lib/icm-message";
import { readRpc } from "@/lib/explorer-rpc";
import { SOFT_READ, isOk } from "@/lib/explorer-soft-status";
import { BURN_CHAINS } from "@/lib/evm-burn";
import { TxFeeBreakdown, useFeeSplit } from "./TxFee";

/* One transaction, in the block page's grammar: status in the section
   header, the hash as the subject with its time beside it, the readings
   a tx is judged by in a strip (what moved, what it cost, how much gas,
   which block, where that block stands in Continuous Execution), the
   identifiers in a compact sheet, then the tx's own sections. */


// how long the indexer is re-asked for a tx it has not reached: it trails
// the chain by seconds to a minute
const INDEX_WAIT_MS = 60_000;

const TX_TYPES: Record<number, string> = {
  0: "Legacy",
  1: "Access list (EIP-2930)",
  2: "Dynamic fee (EIP-1559)",
  3: "Blob (EIP-4844)",
  4: "Set code (EIP-7702)",
};

function icmMessagesInLogs(logs: TxDetail["logs"]): { messageId: string; events: string[] }[] {
  const byId = new Map<string, string[]>();
  for (const log of logs) {
    if (log.address.toLowerCase() !== TELEPORTER_ADDRESS) continue;
    const name = ICM_EVENT_BY_TOPIC[(log.topics[0] ?? "").toLowerCase()];
    const id = (log.topics[1] ?? "").toLowerCase();
    if (!name || !/^0x[0-9a-f]{64}$/.test(id)) continue;
    if (!byId.has(id)) byId.set(id, []);
    const events = byId.get(id)!;
    if (!events.includes(name)) events.push(name);
  }
  return [...byId.entries()].map(([messageId, events]) => ({ messageId, events }));
}

/**
 * A 64-hex hash that is not a transaction here may be an ICM message ID; the
 * two are indistinguishable by shape, so search and any pasted link land on
 * /tx first. Probed only once the tx lookup has genuinely 404'd (after its own
 * retry window), so the ordinary path pays nothing for this.
 */
function useIcmFallback(txHash: string, enabled: boolean): IcmMessage | null {
  const [message, setMessage] = useState<IcmMessage | null>(null);
  useEffect(() => {
    setMessage(null);
    if (!enabled) return;
    let live = true;
    const controller = new AbortController();
    fetch(`/api/icm/message/${txHash}`, { ...SOFT_READ, signal: controller.signal })
      .then((r) => (isOk(r) ? r.json() : null))
      .then((body) => {
        if (live && body && !body.error) setMessage(body as IcmMessage);
      })
      .catch(() => {
        /* a failed probe just leaves the plain not-found panel standing */
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [txHash, enabled]);
  return message;
}

/* Not an error: the hash resolved, just to a different kind of thing. */
function IcmInstead({ network, message }: { network: string; message: IcmMessage }) {
  return (
    <Board divide={false} className="px-5 py-10 md:px-6 md:py-12">
      <p className="font-mono text-[11px] uppercase tracking-[0.22em] text-zinc-400 dark:text-zinc-500">
        Interchain message
      </p>
      <p className="mt-3 break-all font-mono text-[12px] text-zinc-500 dark:text-zinc-400">
        {message.messageId}
      </p>
      <p className="mt-5 max-w-prose text-[13px] leading-relaxed text-zinc-600 dark:text-zinc-400">
        No transaction on this chain carries that hash, but it is the ID of an interchain message
        we index, currently {ICM_STATUS_LABEL[message.status].toLowerCase()}.
      </p>
      <Link
        href={`/explorer/${network}/icm/${message.messageId}`}
        className="group mt-5 inline-flex items-center gap-2 font-mono text-[10px] font-bold uppercase tracking-[0.16em] text-zinc-500 transition-colors hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-zinc-100"
      >
        View the message
        <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </Link>
    </Board>
  );
}

/* Kept for the list pages that still box their status; the detail pages
   state it in the header instead. */
export function StatusPill({ success }: { success: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 border px-2 py-0.5 font-mono text-[10px] uppercase tracking-[0.1em]",
        success
          ? "border-[#4e9a52]/40 bg-[#4e9a52]/10 text-[#3f7d43] dark:border-[#4e9a52]/45 dark:text-[#77c47b]"
          : "border-[#E6212F]/40 bg-[#E6212F]/10 text-[#c11824] dark:border-[#E6212F]/50 dark:text-[#ff6b73]",
      )}
    >
      <span className="size-1 shrink-0 bg-current opacity-80" aria-hidden />
      {success ? "Success" : "Failed"}
    </span>
  );
}

/** the header's status word: quiet when it worked, red with an X when not */
function StatusWord({ success }: { success: boolean }) {
  return success ? (
    <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.16em] text-zinc-500 dark:text-zinc-400">
      Success
    </span>
  ) : (
    <span className="flex shrink-0 items-center gap-1.5 font-mono text-[10px] uppercase tracking-[0.16em] text-[#E6212F]">
      <X className="h-3 w-3" strokeWidth={2.5} />
      Reverted
    </span>
  );
}

/** an address with its name in front of it: the token list's mark
 *  (logo + symbol · name) first, then Sourcify's contract name, then a
 *  protocol fixture's label, which says so when it is a precompile */
function Party({
  addr,
  name,
  href,
  chainId,
  token,
}: {
  addr: string;
  name?: string | null;
  href: string;
  chainId: string;
  token?: { symbol: string; name: string; decimals: number; logoURI: string | null } | null;
}) {
  const known = knownAddress(addr, chainId);
  const label = token ? null : name ?? known?.label;
  const quiet = !!(token || label);
  return (
    <span className="inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1">
      {token && (
        <span className="inline-flex items-center gap-2">
          <TokenMark address={addr} chainId={chainId} token={token} size={18} />
          <span className="text-zinc-500 dark:text-zinc-400">{token.name}</span>
        </span>
      )}
      {label && <span title={known?.note}>{label}</span>}
      {label && known?.abi && <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">precompile</span>}
      <HashChip value={addr} href={href} len={66} className={quiet ? "text-zinc-400 dark:text-zinc-500" : undefined} />
    </span>
  );
}

export function EvmTx({ network, txHash }: { network: string; txHash: string }) {
  const c = useChainContext();
  const base = `/explorer/${network}/${c.chainSlug}`;
  const sym = c.nativeToken ?? "AVAX";
  const indexed = useEvmData<TxDetail>(c.chainId, `tx/${txHash}`, undefined, { retry404Ms: INDEX_WAIT_MS });

  // C-Chain: the RPC answers the second the tx executes; the indexer copy
  // replaces it when it lands, bringing the internal calls with it.
  const liveRpc = CONTINUOUS_EXECUTION_CHAINS.has(String(c.chainId)) ? readRpc(c.chainId, c.rpcUrl) : undefined;
  const fromRpc = useRpcTx(liveRpc, txHash, 10_000);
  // every other chain: the chain's own RPC once the indexer says 404
  const fallbackRpc = !liveRpc && indexed.error === "not found" ? readRpc(c.chainId, c.rpcUrl) : undefined;
  const fromFallback = useRpcTx(fallbackRpc, txHash, 0);
  const t = indexed.data ?? fromRpc.data ?? fromFallback.data;
  // a tx the node holds in its pool: not found would be wrong, it is on its way
  const pending = t ? null : fromRpc.pending ?? fromFallback.pending;
  const loading = !t && !pending && (indexed.loading || fromRpc.loading || fromFallback.loading);
  const error = t || loading || pending ? null : indexed.error ?? (liveRpc ? "not found" : null);
  const watching = fromRpc.watching || fromFallback.watching;
  const stuck = fromRpc.stuck || fromFallback.stuck;
  const retry = indexed.retry;
  const txSize = useTxSize(readRpc(c.chainId, c.rpcUrl), txHash, !!t);

  const icmFallback = useIcmFallback(txHash, error === "not found" && !t);
  const icmMessages = t ? icmMessagesInLogs(t.logs) : [];

  // the execution trace, from the ingestion pipeline (bounded by the tx's
  // block): when it is here it carries the internal calls, token movements
  // and events, so the flat sections for those step aside
  const { trace, state: traceState, retrying } = useTrace(c.chainId, txHash, liveRpc && t ? t.blockNumber : null);
  const traced = traceState === "ready";

  // where the tx's block stands in Continuous Execution
  const life = useBlockLifecycle(liveRpc, t?.blockNumber ?? null);
  const showLife = !!liveRpc && life.supported;

  const { price } = usePrice(c.chainId);
  const usd = price?.price ?? null;

  // names: the called contract's verified record names both the party and
  // the selector, a precompile's ABI stands in for one; the generated
  // registry names the classics after that
  const contracts = useVerifiedContracts(c.chainId, [t?.to]);
  const toContract = t?.to ? contracts.get(t.to.toLowerCase()) : undefined;
  const toPrecompile = knownAddress(t?.to, c.chainId)?.abi;
  const selector = t?.input && t.input.length >= 10 ? t.input.slice(0, 10).toLowerCase() : "";
  const methodName = selector
    ? functionNameFromAbi(toContract?.abi ?? toPrecompile, selector) ?? getFunctionBySelector(selector)?.name ?? null
    : null;
  // a precompile call's arguments, read in the precompile's own terms
  const precompileCall = t && toPrecompile ? decodeFunctionWithAbi(toPrecompile, t.input) : null;

  // token metadata: names the called contract, scales a decoded transfer
  const tokens = useTokenList(c.chainId);
  const toToken = t?.to ? tokens.get(t.to.toLowerCase()) ?? null : null;
  const call = t && toToken ? decodeErc20Call(t.input) : null;
  const transfers = t ? decodeTransferLogs(t.logs) : [];

  // the price actually paid: the RPC copy carries the receipt's effective
  // gas price; the indexer copy carries the tx's own field, which since
  // ACP-176 can sit a little above what the block charged
  const gasPriceWei = fromRpc.data?.gasPrice ?? t?.gasPrice ?? "0";
  const feeWei = t ? BigInt(t.gasUsed) * BigInt(gasPriceWei || "0") : 0n;
  const gasPct = t && t.gasLimit > 0 ? (t.gasUsed / t.gasLimit) * 100 : 0;
  // the fee's parts: the RPC copy carries the bid and its block's base fee range
  const feeFacts = fromRpc.data?.fees ?? fromFallback.data?.fees ?? null;
  const feeSplit = useFeeSplit(liveRpc ?? fallbackRpc, t?.blockNumber, feeFacts);
  // since Helicon (its headers carry the price floor) a tx pays for at least half its gas limit
  const halfLimit = !!t && feeFacts?.floor != null && t.gasUsed === Math.ceil(t.gasLimit / 2);
  // the fee to eight places with the RPC's fee facts, as the Fee box's table reads; a fee under a millionth of the coin in its nano unit or in wei
  const feeFigure = unitParts(formatFeeAmount(feeWei, sym, feeFacts ? 8 : 6));
  const feeNote = [usdOfWei(feeWei, usd), BURN_CHAINS.has(String(c.chainId)) ? "burned" : null, feeFacts ? null : formatNano(gasPriceWei, sym)].filter(Boolean).join(" · ");
  const value = t ? Number(t.value) : 0;

  // the glance layer: the events' names (a precompile's ABI, the
  // registry, then the signature database), what the precompiles changed,
  // the sender's native net, and the story they make
  const precompileEvent = (l: TxDetail["logs"][number]) => decodeEventWithAbi(knownAddress(l.address, c.chainId)?.abi, l)?.name ?? null;
  const topics = t ? [...new Set(t.logs.filter((l) => !precompileEvent(l)).map((l) => (l.topics[0] ?? "").toLowerCase()).filter(Boolean))] : [];
  const unnamedTopics = topics.filter((tp) => !getEventByTopic(tp, 1));
  const sigs = useSignatures(selector && !methodName ? [selector] : [], unnamedTopics);
  // unnamed, the selector itself is the honest word for what was called
  const storyMethod = methodName ?? sigs.fn.get(selector)?.name.split("(")[0] ?? (selector || null);
  const eventNames = t
    ? t.logs
        .map((l) => {
          const tp = (l.topics[0] ?? "").toLowerCase();
          return precompileEvent(l) ?? getEventByTopic(tp, l.topics.length)?.name ?? sigs.ev.get(tp)?.name.split("(")[0] ?? null;
        })
        .filter((n): n is string => !!n)
    : [];
  const acts = t ? precompileActs(c.chainId, t) : [];
  const nativeNet = (() => {
    if (!t) return 0n;
    const refunds = t.internalTxns.filter((it) => it.to?.toLowerCase() === t.from.toLowerCase()).reduce((acc, it) => acc + BigInt(it.value || "0"), 0n);
    // native coin the Native Minter sent the sender shows only in its log
    const minted = acts.reduce((acc, a) => (a.kind === "mint" && a.to === t.from.toLowerCase() ? acc + a.amount : acc), 0n);
    return refunds + minted - BigInt(t.value || "0");
  })();
  const story = t
    ? storyOf({
        actor: t.from,
        to: t.to,
        contractAddress: t.contractAddress,
        success: t.success,
        nativeNet,
        transfers,
        eventNames,
        targetIsToken: !!toToken,
        methodName: storyMethod,
        revertReason: trace?.call.revertReason ?? trace?.call.error ?? null,
        acts,
      })
    : null;

  return (
    <EvmShell network={network}>
      {(loading || pending) && <EvmTxAwaiting hash={txHash} pending={pending} base={base} symbol={sym} />}
      {/* only a real 404 is "not found"; an indexer outage says so */}
      {error === "not found" && !t &&
        (icmFallback ? (
          <IcmInstead network={network} message={icmFallback} />
        ) : (
          <NotFound
            label={stuck ? "Transaction not mined yet" : "Transaction not found"}
            id={txHash}
            note={
              stuck
                ? "The node still held it unmined after ten minutes. Reload to check again."
                : watching
                  ? "Still watching the network: this page fills in if it shows up."
                  : undefined
            }
          />
        ))}
      {error && error !== "not found" && !t && <FeedDown onRetry={retry} />}
      {t && (
        <div className="flex flex-col gap-10">
          <section className="flex flex-col gap-5">
            <SectionHeader
              label="Transaction"
              action={
                <span className="flex shrink-0 items-center gap-4">
                  {!indexed.data && <IndexingMark ms={INDEX_WAIT_MS} />}
                  <StatusWord success={t.success} />
                </span>
              }
            />

            {/* the subject, and when it happened */}
            <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2">
              <SubjectHeadline value={t.hash} copyLabel="Copy transaction hash" />
              <span className="shrink-0 font-mono text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400">
                {formatTime(t.timestamp)}
                <span className="text-zinc-400 dark:text-zinc-500"> · {timeAgo(t.timestamp)}</span>
              </span>
            </div>

            {/* the split: what happened and who, on the left; the readings a
                tx is judged by, stacked in a rail on the right */}
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_21rem]">
              <div className="flex min-w-0 flex-col gap-6">
                {/* what happened, for anyone */}
                {story && (
                  <EvmTxStory
                    story={story}
                    actor={t.from}
                    chainId={c.chainId}
                    base={base}
                    symbol={sym}
                    tokens={tokens}
                    usd={usd}
                    counts={{ transfers: transfers.length, events: t.logs.length, calls: trace ? flatten(trace.call).length : null }}
                  />
                )}

                {/* the parties and the call */}
                <Board divide={false} className="px-5 md:px-6">
                <SpecSheet>
                  <SpecLine label="From">
                    <Party addr={t.from} href={`${base}/address/${t.from}`} chainId={c.chainId} token={tokens.get(t.from.toLowerCase())} />
                  </SpecLine>
                  {t.to ? (
                    <SpecLine label="To">
                      <Party addr={t.to} name={toContract?.name} href={`${base}/address/${t.to}`} chainId={c.chainId} token={toToken} />
                    </SpecLine>
                  ) : t.contractAddress ? (
                    <SpecLine label="Contract Created">
                      <HashChip value={t.contractAddress} href={`${base}/address/${t.contractAddress}`} len={66} />
                    </SpecLine>
                  ) : (
                    <SpecLine label="To">Contract creation</SpecLine>
                  )}
                  {selector && (
                    <SpecLine label="Method">
                      <span className="inline-flex flex-wrap items-baseline gap-x-3">
                        {methodName ? (
                          <>
                            <span className="font-mono">{methodName}</span>
                            {call && toToken && (
                              <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
                                {formatTokenAmount(call.amount, toToken.decimals)}
                                <TokenMark address={t.to} chainId={c.chainId} token={toToken} size={14} />
                                <span className="text-zinc-400 dark:text-zinc-500">
                                  {call.from ? `from ${truncate(call.from, 8)} ` : ""}to {truncate(call.to, 8)}
                                </span>
                              </span>
                            )}
                            <span className="font-mono text-[12px] text-zinc-400 dark:text-zinc-500">{selector}</span>
                          </>
                        ) : (
                          <span className="font-mono text-zinc-500 dark:text-zinc-400">{selector}</span>
                        )}
                      </span>
                    </SpecLine>
                  )}
                  {precompileCall && precompileCall.params.length > 0 && (
                    <SpecLine label="Arguments" align="start">
                      <PrecompileArgs params={precompileCall.params} base={base} chainId={c.chainId} symbol={sym} />
                    </SpecLine>
                  )}
                  <SpecLine label="Block">
                    <span className="inline-flex flex-wrap items-baseline gap-x-3">
                      <Link href={`${base}/block/${t.blockNumber}`} className="font-mono text-[#0061E2] hover:text-[#E6212F] dark:text-[#5f9dff]">
                        #{formatNumber(t.blockNumber)}
                      </Link>
                      <span className="font-mono text-[12px] font-normal text-zinc-400 dark:text-zinc-500">position {t.txIndex}</span>
                    </span>
                  </SpecLine>
                  <SpecLine label="Nonce">{formatNumber(t.nonce)}</SpecLine>
                  <SpecLine label="Type">{TX_TYPES[t.type] ?? `Type ${t.type}`}</SpecLine>
                  {txSize !== null && (
                    <SpecLine label="Size">
                      <ByteSize bytes={txSize} />
                    </SpecLine>
                  )}
                  {t.input && t.input !== "0x" && (
                    <SpecLine label="Input" align="start">
                      <span className="inline-flex max-w-full items-center gap-2">
                        <span className="block max-w-full break-all font-mono text-[12px] text-zinc-600 dark:text-zinc-400">
                          {truncate(t.input, 96)}
                        </span>
                        <CopyButton text={t.input} />
                      </span>
                    </SpecLine>
                  )}
                </SpecSheet>
                </Board>
              </div>

              {/* the readings: the rail stands as tall as the column beside
                  it, its rows sharing the height, so both end on one line */}
              <Board divide={false} className="flex flex-col border">
                {/* finality: the tx is final the moment its block is accepted */}
                <RailRow label="Status">
                  {t.success ? "Final" : <span className="text-[#E6212F]">Reverted</span>}
                </RailRow>
                {/* the state root is bookkeeping a later block does, not finality */}
                {showLife && (
                  <RailRow
                    label="State Root"
                    href={life.settledBy ? `${base}/block/${life.settledBy}` : undefined}
                  >
                    {life.ready ? (
                      <span className="flex items-center gap-2.5">
                        <PhaseTrack phase={life.phase} label={false} />
                        {life.settledBy ? `#${formatNumber(life.settledBy)}` : <span className="text-zinc-400 dark:text-zinc-500">accepted</span>}
                      </span>
                    ) : (
                      "…"
                    )}
                  </RailRow>
                )}
                <RailRow label="Value" sub={value > 0 ? usdOfWei(t.value, usd) : undefined}>
                  <span className={cn(value === 0 && "text-zinc-400 dark:text-zinc-600")}>
                    {value > 0 ? formatEther(t.value, { decimals: value / 1e18 >= 1 ? 4 : 6 }) : "0"} <span className={UNIT}>{sym}</span>
                  </span>
                </RailRow>
                {/* with the RPC's fee facts the box holds the fee's parts, and its own link to the gas page */}
                <RailRow
                  label="Fee"
                  href={feeFacts ? undefined : `${base}/gas`}
                  sub={
                    feeFacts ? (
                      <TxFeeBreakdown facts={feeFacts} split={feeSplit} symbol={sym} type={t.type} gas={t.gasUsed} note={feeNote} href={`${base}/gas`} />
                    ) : (
                      feeNote || undefined
                    )
                  }
                >
                  <span className="text-red-700 dark:text-red-300">{feeFigure.value}</span> <span className={UNIT}>{feeFigure.unit}</span>
                </RailRow>
                {/* ACP-194: the receipt charges max(used, limit / 2), and the fee
                    is paid on that */}
                <RailRow
                  label="Gas Charged"
                  sub={
                    <span className="flex flex-col gap-1.5">
                      <span className="flex items-center gap-2">
                        <span className="h-1 w-24 bg-zinc-100 dark:bg-zinc-900">
                          <span
                            className={cn("block h-full", gasPct >= 95 ? "bg-[#E6212F]" : "bg-[#A2AFB2] dark:bg-zinc-600")}
                            style={{ width: `${Math.max(gasPct > 0 ? 1.5 : 0, Math.min(100, gasPct)).toFixed(1)}%` }}
                          />
                        </span>
                        {gasPct.toFixed(0)}% of the {formatNumber(t.gasLimit)} limit
                      </span>
                      {halfLimit && <span>the minimum charge: half the gas limit</span>}
                    </span>
                  }
                >
                  {formatNumber(t.gasUsed)}
                </RailRow>
              </Board>
            </div>
          </section>

          {liveRpc && <EvmTrace trace={trace} state={traceState} retrying={retrying} chainId={c.chainId} base={base} sender={t.from} symbol={sym} charged={t.gasUsed} />}

          {!traced && transfers.length > 0 && (
            <section className="flex flex-col gap-4">
              <SectionHeader label={`Token Transfers · ${transfers.length}`} />
              <Board>
                <div className={cn(HEAD, "grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]")}>
                  <span>Token</span>
                  <span>From</span>
                  <span>To</span>
                  <span className="text-right">Amount</span>
                </div>
                {transfers.map((x) => {
                  const tok = tokens.get(x.token);
                  return (
                    <div
                      key={x.logIndex}
                      className={cn(ROW, "md:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)]")}
                    >
                      <span className="flex min-w-0 items-center gap-2 font-mono text-[12.5px]">
                        <TokenLogo address={x.token} chainId={c.chainId} token={tok} size={18} />
                        {tok ? (
                          <Link href={`${base}/address/${x.token}`} className="truncate hover:text-[#E6212F]">
                            <span className="font-medium text-zinc-900 dark:text-zinc-50">{tok.symbol}</span>
                            <span className="ml-2 text-zinc-400 dark:text-zinc-500">{tok.name}</span>
                          </Link>
                        ) : (
                          <HashChip value={x.token} href={`${base}/address/${x.token}`} len={12} />
                        )}
                      </span>
                      <span className="min-w-0">
                        <CellLabel>From</CellLabel>
                        <HashChip value={x.from} href={`${base}/address/${x.from}`} len={12} />
                      </span>
                      <span className="min-w-0">
                        <CellLabel>To</CellLabel>
                        <HashChip value={x.to} href={`${base}/address/${x.to}`} len={12} />
                      </span>
                      <span className="font-mono text-[12.5px] tabular-nums text-zinc-900 md:text-right dark:text-zinc-50">
                        <CellLabel>Amount</CellLabel>
                        {tok ? (
                          <>
                            {formatTokenAmount(x.amount, tok.decimals)} <span className="text-[11px] text-zinc-400 dark:text-zinc-500">{tok.symbol}</span>
                          </>
                        ) : (
                          <span className="text-zinc-500 dark:text-zinc-400">{x.amount.toString()}</span>
                        )}
                      </span>
                    </div>
                  );
                })}
              </Board>
            </section>
          )}

          {!traced && t.internalTxns.length > 0 && (
            <section className="flex flex-col gap-4">
              <SectionHeader label={`Internal Transactions · ${t.internalTxns.length}`} />
              <Board>
                <div className={cn(HEAD, "grid-cols-[1fr_1fr_0.8fr_0.6fr]")}>
                  <span>From</span>
                  <span>To</span>
                  <span className="text-right">Value</span>
                  <span className="text-right">Type</span>
                </div>
                {t.internalTxns.map((it, i) => (
                  <div
                    key={i}
                    className={cn(ROW, "md:grid-cols-[1fr_1fr_0.8fr_0.6fr]")}
                  >
                    <span className="min-w-0">
                      <CellLabel>From</CellLabel>
                      <HashChip value={it.from} href={`${base}/address/${it.from}`} len={16} />
                    </span>
                    <span className="min-w-0">
                      <CellLabel>To</CellLabel>
                      {it.to ? <HashChip value={it.to} href={`${base}/address/${it.to}`} len={16} /> : "—"}
                    </span>
                    <span className="font-mono text-[12px] tabular-nums text-zinc-700 md:text-right dark:text-zinc-300">
                      <CellLabel>Value</CellLabel>
                      {formatEther(it.value, { symbol: sym })}
                      {usdOfWei(it.value, usd) && (
                        <span className="ml-2 text-[11px] text-zinc-400 dark:text-zinc-500">{usdOfWei(it.value, usd)}</span>
                      )}
                    </span>
                    <span className="font-mono text-[11px] uppercase tracking-[0.1em] text-zinc-400 md:text-right dark:text-zinc-500">
                      <CellLabel>Type</CellLabel>
                      {it.callType || "call"}
                    </span>
                  </div>
                ))}
              </Board>
            </section>
          )}

          {icmMessages.length > 0 && (
            <section className="flex flex-col gap-4">
              <SectionHeader label={`Interchain Messages · ${icmMessages.length}`} />
              <Board>
                {icmMessages.map((m) => (
                  <div
                    key={m.messageId}
                    className="flex flex-col gap-1.5 px-5 py-3.5 md:flex-row md:items-center md:justify-between md:gap-4 md:px-6"
                  >
                    <span className="min-w-0">
                      <CellLabel>Message</CellLabel>
                      <HashChip value={m.messageId} href={`/explorer/${network}/icm/${m.messageId}`} len={24} />
                    </span>
                    <span className="shrink-0 font-mono text-[10px] uppercase tracking-[0.14em] text-zinc-400 dark:text-zinc-500">
                      {m.events.join(" · ")}
                    </span>
                  </div>
                ))}
              </Board>
            </section>
          )}

          {!traced && <TxLogs logs={t.logs} base={base} chainId={c.chainId} symbol={sym} />}
        </div>
      )}
    </EvmShell>
  );
}
