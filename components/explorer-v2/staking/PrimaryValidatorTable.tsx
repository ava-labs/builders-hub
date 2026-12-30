"use client";

import Link from "next/link";
import { cn } from "@/lib/utils";
import { Board, CellLabel, EmptyRow, HEAD, ROW, RowSkeleton, idInk } from "@/components/explorer-v2/ui";
import { MAX_TOTAL_STAKE_AVAX, NO_VERSION, type Sort, type SortKey, type StatusRow } from "@/lib/validator-triage";
import { NA, STATUS_INK, daysLeftTone } from "./TriageFilters";
import { fmtCompact } from "./data";

const GRID = "md:grid-cols-[2.5rem_minmax(0,1fr)_6rem_6.5rem_6.5rem_4.75rem_3.25rem_4.75rem_4.75rem_4.75rem]";
// a network no crawler watches has no miss rate: its roster drops that column, facet and preset
const ROSTER_GRID = "md:grid-cols-[2.5rem_minmax(0,1fr)_6rem_6.5rem_6.5rem_4.75rem_3.25rem_4.75rem_4.75rem]";

function uptimeTone(pct: number, need: number): string {
  if (pct >= 99) return "text-zinc-700 dark:text-zinc-300";
  if (pct >= need) return "text-amber-600 dark:text-amber-400";
  return "text-[#E6212F]";
}

function missRateTone(pct: number): string {
  if (pct === 0) return "text-zinc-700 dark:text-zinc-300";
  if (pct < 5) return "text-amber-600 dark:text-amber-400";
  return "text-[#E6212F]";
}

function stakeBreakdown(r: StatusRow): string {
  const cap = Math.min(5 * r.ownStake, MAX_TOTAL_STAKE_AVAX);
  return `Own: ${fmtCompact(r.ownStake)} AVAX · Delegated: ${fmtCompact(r.delegatedStake)} AVAX · Available: ${fmtCompact(r.freeSpace)} AVAX (cap: ${fmtCompact(cap)} AVAX)`;
}

function OnlineDot({ online }: { online: boolean | null }) {
  if (online === null) return <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-zinc-300 dark:bg-zinc-700" title="Connection not reported" />;
  return online ? (
    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500 dark:bg-emerald-400" title="Online" />
  ) : (
    <span className="h-2 w-2 shrink-0 rounded-full ring-[1.5px] ring-inset ring-[#E6212F]" title="Offline" />
  );
}

export function PrimaryValidatorTable({
  rows,
  filtered,
  shown,
  rosterOnly,
  sort,
  onToggleSort,
  paintOf,
  need,
  nodeHref,
  waitingOnCrawler,
  p2pFailed,
  sdkFailed,
  filtering,
  onClearAll,
}: {
  rows: StatusRow[] | null;
  filtered: StatusRow[];
  shown: number;
  rosterOnly: boolean;
  sort: Sort;
  onToggleSort: (k: SortKey) => void;
  paintOf: Map<string, string>;
  need: number;
  nodeHref: (nodeId: string) => string;
  waitingOnCrawler: boolean;
  p2pFailed: boolean;
  sdkFailed: boolean;
  filtering: boolean;
  onClearAll: () => void;
}) {
  const grid = rosterOnly ? ROSTER_GRID : GRID;
  const SortHeader = ({ label, k }: { label: string; k: SortKey }) => {
    const active = sort.key === k;
    return (
      <button
        onClick={() => onToggleSort(k)}
        className={cn("uppercase tracking-[0.14em] transition-colors hover:text-zinc-900 dark:hover:text-zinc-100", active && "text-zinc-900 dark:text-zinc-100")}
      >
        {label}
        {active ? (sort.dir === -1 ? " ↓" : " ↑") : ""}
      </button>
    );
  };

  return (
    <Board divide={false}>
      {/* a tablet scrolls the ledger sideways; phones stack, desktops fit */}
      <div className="overflow-x-auto">
        <div className="md:min-w-[64rem]">
          <div className={cn(HEAD, grid, "border-b border-zinc-200 dark:border-zinc-800")}>
            <span>#</span>
            <span>Node</span>
            <span><SortHeader label="Version" k="version" /></span>
            <span className="whitespace-nowrap text-right"><SortHeader label="Total Stake" k="stake" /></span>
            <span className="whitespace-nowrap text-right"><SortHeader label="Available" k="freeSpace" /></span>
            <span className="text-right"><SortHeader label="Delegators" k="delegators" /></span>
            <span className="text-right"><SortHeader label="Fee" k="fee" /></span>
            <span className="text-right"><SortHeader label="Uptime" k="uptime" /></span>
            <span className="whitespace-nowrap text-right"><SortHeader label="Days Left" k="daysLeft" /></span>
            {!rosterOnly && <span className="whitespace-nowrap text-right"><SortHeader label="Miss · 14d" k="missRate" /></span>}
          </div>
          {!rows && !sdkFailed && <RowSkeleton n={12} />}
          {rows &&
            filtered.slice(0, shown).map((r: StatusRow, i) => {
              const breakdown = stakeBreakdown(r);
              return (
                <Link
                  key={r.nodeId}
                  href={nodeHref(r.nodeId)}
                  title={r.ip ? `${r.nodeId} · ${r.ip}` : r.nodeId}
                  className={cn(ROW, "grid-cols-4 gap-x-3 md:gap-x-4", grid, "border-b border-zinc-100 last:border-b-0 dark:border-zinc-900")}
                >
                  <span className="hidden font-mono text-[12px] tabular-nums text-zinc-400 md:block dark:text-zinc-500">{i + 1}</span>
                  <span className="col-span-4 flex min-w-0 items-center gap-2 md:col-span-1">
                    <OnlineDot online={r.online} />
                    <span className={cn("flex min-w-0 font-mono text-[12px]", idInk)}>
                      <span className="truncate">{r.nodeId.slice(0, -6)}</span>
                      <span className="shrink-0">{r.nodeId.slice(-6)}</span>
                    </span>
                  </span>
                  <span className="min-w-0">
                    <CellLabel>Version</CellLabel>
                    <span className="flex items-center gap-1.5 font-mono text-[12px]">
                      <span className="h-2 w-2 shrink-0 rounded-[1px]" style={{ background: paintOf.get(r.version ?? NO_VERSION) ?? "#a1a1aa" }} />
                      <span className={cn("truncate", STATUS_INK[r.status])}>{r.version ?? "unknown"}</span>
                    </span>
                  </span>
                  <span className="md:text-right" title={breakdown}>
                    <CellLabel>Stake</CellLabel>
                    <span className="font-mono text-[12.5px] tabular-nums text-zinc-900 dark:text-zinc-50">
                      {fmtCompact(r.stake)} <span className="text-[11px] text-zinc-400 dark:text-zinc-500">AVAX</span>
                    </span>
                  </span>
                  <span className="md:text-right" title={breakdown}>
                    <CellLabel>Available</CellLabel>
                    {r.freeSpace < 1 ? (
                      <span className="font-mono text-[12px] text-zinc-400 dark:text-zinc-500">Full</span>
                    ) : (
                      <span className="font-mono text-[12.5px] tabular-nums text-zinc-900 dark:text-zinc-50">
                        {fmtCompact(r.freeSpace)} <span className="text-[11px] text-zinc-400 dark:text-zinc-500">AVAX</span>
                      </span>
                    )}
                  </span>
                  <span className="md:text-right">
                    <CellLabel>Delegators</CellLabel>
                    <span className="font-mono text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400">{r.delegators.toLocaleString("en-US")}</span>
                  </span>
                  <span className="md:text-right">
                    <CellLabel>Fee</CellLabel>
                    <span className="font-mono text-[12px] tabular-nums text-zinc-500 dark:text-zinc-400">{r.fee !== null ? `${r.fee.toFixed(0)}%` : NA}</span>
                  </span>
                  <span className="md:text-right">
                    <CellLabel>Uptime</CellLabel>
                    <span className={cn("font-mono text-[12px] tabular-nums", r.uptime !== null && uptimeTone(r.uptime, need))}>
                      {r.uptime !== null ? `${r.uptime.toFixed(2)}%` : NA}
                    </span>
                  </span>
                  <span className="md:text-right">
                    <CellLabel>Days left</CellLabel>
                    <span className={cn("font-mono text-[12px] tabular-nums", r.daysLeft !== null && daysLeftTone(r.daysLeft))}>{r.daysLeft ?? NA}</span>
                  </span>
                  {!rosterOnly && (
                    <span className="md:text-right">
                      <CellLabel>Miss · 14d</CellLabel>
                      <span className={cn("font-mono text-[12px] tabular-nums", r.missRate !== null && missRateTone(r.missRate))}>
                        {r.missRate !== null ? `${r.missRate.toFixed(1)}%` : NA}
                      </span>
                    </span>
                  )}
                </Link>
              );
            })}
          {rows && filtered.length === 0 && (
            <EmptyRow>
              {waitingOnCrawler ? (
                p2pFailed ? (
                  <>
                    the crawler feed is unavailable, so the uptime, miss rate and time-left filters cannot apply.{" "}
                    <button type="button" onClick={onClearAll} className="text-[#0061E2] hover:underline dark:text-[#5f9dff]">
                      Clear the filter
                    </button>
                  </>
                ) : (
                  "loading uptime, miss rate and time left from the crawler feed…"
                )
              ) : filtering ? (
                <>
                  no validators match.{" "}
                  <button type="button" onClick={onClearAll} className="text-[#0061E2] hover:underline dark:text-[#5f9dff]">
                    Clear the filter
                  </button>
                </>
              ) : (
                "no validators found"
              )}
            </EmptyRow>
          )}
          {sdkFailed && !rows && (
            <EmptyRow>
              <span className="text-[#E6212F]">validator feed unavailable</span>
            </EmptyRow>
          )}
        </div>
      </div>
    </Board>
  );
}
