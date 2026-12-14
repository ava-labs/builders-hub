import type { Fixed } from "../../fixed";
import { PHARAOH_POOLS_QUESTION, PHARAOH_VOLUME_QUESTION } from "../../apps-list";
import { DAYS14, change, win } from "./sources";
import { panel, series, stat } from "./visual";

/* Pharaoh's detail cards, beside its standard one: swap volume with its traders and fees, and its pools. Built on the
   shared $DEX shorthand (protocols.ts, macros.ts) with Pharaoh's slug, so a swap's value and fee read as they do on the
   DEX cards: the stablecoin or WAVAX leg, and swaps between other tokens left out. */
const FROM = `(${DAYS14}, 'pharaoh')`;
const RECENT = "block_time >= now() - INTERVAL 7 DAY";
const PRIOR = "block_time < now() - INTERVAL 7 DAY";

export function pharaohVolume(): Fixed {
  const daily = "SELECT toDate(block_time) AS day, ifNull(round(sum(usd), 2), 0) AS volume_usd, uniqExact(tx, pool) AS swaps, uniqExact(trader) AS traders, ifNull(round(sum(fee_usd), 2), 0) AS fees_usd FROM legs GROUP BY day";
  return {
    q: PHARAOH_VOLUME_QUESTION,
    title: "Pharaoh volume and fees",
    note: "Swap volume on Pharaoh per day for the last 14 whole days, with its swaps, traders and the fees its swaps paid. The volume counts the stablecoin leg of each swap, or its WAVAX leg at the price of that hour, and leaves out swaps between other tokens. Fees are the swap's fee rate times its volume, where the pool's rate is known. The change compares the last 7 whole days with the 7 before them.",
    sql: `$DEX${FROM} SELECT day, volume_usd, swaps, traders, fees_usd, ${[...win("volume_usd", "volume", "day"), ...win("fees_usd", "fees", "day"), ...win("swaps", "swaps", "day")].join(", ")} FROM (${daily}) ORDER BY day\nLIMIT 2000`,
    chart: { kind: "bar", x: "day", series: [{ column: "volume_usd", label: "Volume", unit: "USD" }, { column: "fees_usd", label: "Fees", unit: "USD" }] },
    drill: { sql: "$POOLS('pharaoh') SELECT l.block_time AS t, l.block_number AS block_number, concat('0x', hex(l.transaction_hash)) AS tx_hash, lower(concat('0x', hex(l.tx_from))) AS from_address, lower(concat('0x', hex(l.address))) AS contract FROM raw_logs AS l WHERE l.chain_id = 43114 AND l.block_time >= toDateTime({{day}}) AND l.block_time < toDateTime({{day}}) + INTERVAL 1 DAY AND l.topic0 IN (v2_swap, v3_swap, lb_swap, v4_swap, woo_swap) AND if(l.topic0 = v4_swap, l.topic1, l.address) IN (SELECT pool FROM pools) ORDER BY l.block_time DESC LIMIT 50", title: "Pharaoh swaps on {{day}}" },
    visual: {
      stats: [stat("Volume growth", "volume_change_pct", "percent", "week on week"), stat("Volume", "volume_7d", "usd", "last 7 days"), stat("Fee growth", "fees_change_pct", "percent", "week on week"), stat("Fees", "fees_7d", "usd", "last 7 days")],
      panels: [{ ...panel("Volume per day", "bar", [series("volume_usd", "Volume", "bar", "usd")], "full"), x: "day" }, { ...panel("Traders per day", "line", [series("traders", "Traders", "line")], "half"), x: "day" }, { ...panel("Fees per day", "bar", [series("fees_usd", "Fees", "bar", "usd")], "half"), x: "day" }],
      callouts: [],
    },
    followups: ["Which Pharaoh pools had the most volume this week?", "Pharaoh swaps per hour over the last 7 days", "Who traded the most on Pharaoh in the last 7 days?"],
  };
}

export function pharaohPools(): Fixed {
  const sum = (when: string) => `ifNull(round(sumIf(usd, ${when}), 2), 0)`;
  const sql =
    `$DEX${FROM} SELECT lower(concat('0x', hex(pool))) AS contract, ${sum(RECENT)} AS volume_7d_usd, ${sum(PRIOR)} AS volume_prior_7d_usd, ${change("volume_7d_usd", "volume_prior_7d_usd")} AS change_pct, ` +
    `uniqExactIf(tx, pool, ${RECENT}) AS swaps_7d, uniqExactIf(trader, ${RECENT}) AS traders_7d FROM legs GROUP BY pool ORDER BY volume_7d_usd DESC LIMIT 15`;
  const col = (column: string, label: string, format: "usd" | "percent") => ({ ...series(column, label, "bar", format), mark: "auto" as const });
  const rank = (title: string, kind: "dumbbell" | "diverging", s: ReturnType<typeof col>[], sortBy: string) => ({ title, kind, x: "contract", series: s, markers: [], bands: [], stacked: false, sortBy, sortDir: "desc" as const, topN: 15, referenceLines: [], width: "full" as const });
  return {
    q: PHARAOH_POOLS_QUESTION,
    title: "Pharaoh pools",
    note: "The 15 Pharaoh pools with the most swap volume in the last 7 whole days, beside the 7 days before them, with the change, the swaps and the traders. The volume counts the stablecoin leg of each swap, or its WAVAX leg at the price of that hour, and leaves out swaps between other tokens.",
    sql,
    chart: { kind: "bar", x: "contract", series: [{ column: "volume_7d_usd", label: "Last 7 days", unit: "USD" }, { column: "volume_prior_7d_usd", label: "7 days before", unit: "USD" }] },
    drill: null,
    visual: {
      stats: [{ label: "Volume", column: "volume_7d_usd", agg: "sum", format: "usd", sub: "top 15 pools, last 7 days" }, { label: "Highest growth", column: "change_pct", agg: "max", format: "percent", sub: "one pool" }, { label: "Steepest fall", column: "change_pct", agg: "min", format: "percent", sub: "one pool" }, { label: "Swaps", column: "swaps_7d", agg: "sum", format: "compact", sub: "top 15 pools, last 7 days" }],
      panels: [rank("Volume, now and before", "dumbbell", [col("volume_7d_usd", "Last 7 days", "usd"), col("volume_prior_7d_usd", "7 days before", "usd")], "volume_7d_usd"), rank("Change in volume", "diverging", [col("change_pct", "Change", "percent")], "change_pct")],
      callouts: [],
    },
    followups: ["Which Pharaoh pools had the most traders this week?", "Pharaoh volume per day over the last 14 days", "Which Pharaoh pool earned the most fees this week?"],
  };
}
