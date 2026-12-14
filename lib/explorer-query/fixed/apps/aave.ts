import type { Fixed } from "../../fixed";
import { AAVE_ASSETS_QUESTION, AAVE_FLOWS_QUESTION, AAVE_LIQUIDATIONS_QUESTION } from "../../apps-list";
import { DAYS14, change, win } from "./sources";
import { panel, series, stat } from "./visual";

/* Aave's detail cards, beside its standard one: money in and out, liquidations, and the assets. Built on the shared
   $LEND and $LIQUIDATIONS shorthands (lending.ts) with Aave v3's slug, so a price, an asset and a window read as they
   do on the Lending cards. */
const FROM = `(${DAYS14}, 'aave-v3')`;
const RECENT = "t >= now() - INTERVAL 7 DAY";
const PRIOR = "t < now() - INTERVAL 7 DAY";
const usd = (column: string, label: string, below = false) => ({ ...series(column, label, "bar", "usd"), ...(below ? { below: true } : {}) });
const flows = (title: string, a: ReturnType<typeof usd>, b: ReturnType<typeof usd>) => ({ ...panel(title, "bar", [a, b], "full"), net: true });

export function aaveFlows(): Fixed {
  const daily = "SELECT toDate(t) AS day, ifNull(round(sumIf(usd, action = 'supply'), 2), 0) AS deposits_usd, ifNull(round(sumIf(usd, action = 'withdraw'), 2), 0) AS withdrawals_usd, ifNull(round(sumIf(usd, action = 'borrow'), 2), 0) AS borrows_usd, ifNull(round(sumIf(usd, action = 'repay'), 2), 0) AS repayments_usd FROM actions WHERE action IN ('supply', 'withdraw', 'borrow', 'repay') GROUP BY day";
  return {
    q: AAVE_FLOWS_QUESTION,
    title: "Aave deposits and borrows",
    note: "Deposits, withdrawals, borrows and repayments on Aave v3 per day, in USD at the price of each action's hour, for the last 14 whole days. Net deposits are deposits less withdrawals. The change compares the last 7 whole days with the 7 before them. Actions on an asset with no price are left out of the dollars.",
    sql: `$LEND${FROM} SELECT day, deposits_usd, withdrawals_usd, borrows_usd, repayments_usd, ${[...win("deposits_usd", "deposits", "day"), ...win("borrows_usd", "borrows", "day"), ...win("deposits_usd - withdrawals_usd", "net", "day")].join(", ")} FROM (${daily}) ORDER BY day\nLIMIT 2000`,
    chart: { kind: "bar", x: "day", series: [{ column: "deposits_usd", label: "Deposits", unit: "USD" }, { column: "withdrawals_usd", label: "Withdrawals", unit: "USD" }, { column: "borrows_usd", label: "Borrows", unit: "USD" }, { column: "repayments_usd", label: "Repayments", unit: "USD" }] },
    drill: { sql: "$LEND(toDateTime({{day}}), toDateTime({{day}}) + INTERVAL 1 DAY, 'aave-v3') SELECT t, action, lower(concat('0x', hex(asset))) AS token, lower(concat('0x', hex(who))) AS account, amount, round(usd, 2) AS value_usd, concat('0x', hex(tx)) AS tx_hash FROM actions WHERE action IN ('supply', 'withdraw', 'borrow', 'repay') ORDER BY usd DESC LIMIT 50", title: "Aave actions on {{day}}" },
    visual: {
      stats: [stat("Deposit growth", "deposits_change_pct", "percent", "week on week"), stat("Deposits", "deposits_7d", "usd", "last 7 days"), stat("Borrow growth", "borrows_change_pct", "percent", "week on week"), stat("Net deposits", "net_7d", "usd", "last 7 days")],
      panels: [flows("Deposits and withdrawals", usd("deposits_usd", "Deposits"), usd("withdrawals_usd", "Withdrawals", true)), flows("Borrows and repayments", usd("borrows_usd", "Borrows"), usd("repayments_usd", "Repayments", true))].map((p) => ({ ...p, x: "day" })),
      callouts: [],
    },
    followups: ["Which Aave assets were deposited the most this week?", "Who borrowed the most on Aave in the last 7 days?", "Aave borrows per day over the last 30 days"],
  };
}

export function aaveLiquidations(): Fixed {
  const daily = "SELECT toDate(t) AS day, count() AS liquidations, uniqExact(borrower) AS borrowers, ifNull(round(sum(debt_usd), 2), 0) AS debt_repaid_usd, ifNull(round(sum(collateral_usd), 2), 0) AS collateral_seized_usd FROM liquidations GROUP BY day ORDER BY day WITH FILL FROM toDate(now()) - 14 TO toDate(now())";
  return {
    q: AAVE_LIQUIDATIONS_QUESTION,
    title: "Aave liquidations",
    note: "Liquidations on Aave v3 per day: the debt repaid and the collateral the borrowers lost, in USD at the price of each liquidation's hour, for the last 14 whole days. The change compares the last 7 whole days with the 7 before them.",
    sql: `$LIQUIDATIONS${FROM} SELECT day, liquidations, borrowers, debt_repaid_usd, collateral_seized_usd, ${[...win("liquidations", "liquidations", "day"), ...win("debt_repaid_usd", "debt", "day")].join(", ")} FROM (${daily}) ORDER BY day\nLIMIT 2000`,
    chart: { kind: "bar", x: "day", series: [{ column: "debt_repaid_usd", label: "Debt repaid", unit: "USD" }, { column: "collateral_seized_usd", label: "Collateral seized", unit: "USD" }, { column: "liquidations", label: "Liquidations", unit: "liquidations" }] },
    drill: { sql: "$LIQUIDATIONS(toDateTime({{day}}), toDateTime({{day}}) + INTERVAL 1 DAY, 'aave-v3') SELECT t, lower(concat('0x', hex(borrower))) AS borrower_address, lower(concat('0x', hex(debt_asset))) AS debt_token, round(debt_usd, 2) AS debt_repaid_usd, lower(concat('0x', hex(collateral_asset))) AS collateral_token, round(collateral_usd, 2) AS collateral_seized_usd, lower(concat('0x', hex(liquidator))) AS liquidator_address, concat('0x', hex(tx)) AS tx_hash FROM liquidations ORDER BY debt_usd DESC LIMIT 50", title: "Aave liquidations on {{day}}" },
    visual: {
      stats: [stat("Liquidation growth", "liquidations_change_pct", "percent", "week on week"), stat("Liquidations", "liquidations_7d", "number", "last 7 days"), stat("Debt repaid growth", "debt_change_pct", "percent", "week on week"), stat("Debt repaid", "debt_7d", "usd", "last 7 days")],
      panels: [{ ...panel("Debt repaid and collateral seized", "bar", [usd("debt_repaid_usd", "Debt repaid"), usd("collateral_seized_usd", "Collateral seized")], "full"), x: "day" }, { ...panel("Liquidations per day", "bar", [series("liquidations", "Liquidations", "bar", "number")], "full"), x: "day" }],
      callouts: [],
    },
    followups: ["Which Aave borrowers were liquidated the most in 30 days?", "Which collateral did Aave seize the most this week?", "Who liquidated the most on Aave in the last 7 days?"],
  };
}

export function aaveAssets(): Fixed {
  const sum = (action: string, when: string) => `ifNull(round(sumIf(usd, action = '${action}' AND ${when}), 2), 0)`;
  const sql =
    `$LEND${FROM} SELECT token, ${sum("supply", RECENT)} AS deposits_7d_usd, ${sum("supply", PRIOR)} AS deposits_prior_7d_usd, ${change("deposits_7d_usd", "deposits_prior_7d_usd")} AS deposits_change_pct, ` +
    `${sum("borrow", RECENT)} AS borrows_7d_usd, ${sum("borrow", PRIOR)} AS borrows_prior_7d_usd, ${change("borrows_7d_usd", "borrows_prior_7d_usd")} AS borrows_change_pct ` +
    `FROM (SELECT t, action, usd, lower(concat('0x', hex(asset))) AS token FROM actions WHERE action IN ('supply', 'borrow')) GROUP BY token ORDER BY deposits_7d_usd DESC LIMIT 15`;
  const col = (column: string, label: string, format: "usd" | "percent") => ({ ...series(column, label, "bar", format), mark: "auto" as const });
  const rank = (title: string, kind: "dumbbell" | "diverging", s: ReturnType<typeof col>[], sortBy: string) => ({ title, kind, x: "token", series: s, markers: [], bands: [], stacked: false, sortBy, sortDir: "desc" as const, topN: 15, referenceLines: [], width: "full" as const });
  return {
    q: AAVE_ASSETS_QUESTION,
    title: "Aave assets",
    note: "The 15 assets with the most deposits on Aave v3 in the last 7 whole days, beside the 7 days before them, with the change in deposits and in borrows. In USD at the price of each action's hour.",
    sql,
    chart: { kind: "bar", x: "token", series: [{ column: "deposits_7d_usd", label: "Last 7 days", unit: "USD" }, { column: "deposits_prior_7d_usd", label: "7 days before", unit: "USD" }] },
    drill: null,
    visual: {
      stats: [{ label: "Deposits", column: "deposits_7d_usd", agg: "sum", format: "usd", sub: "top 15 assets, last 7 days" }, { label: "Borrows", column: "borrows_7d_usd", agg: "sum", format: "usd", sub: "top 15 assets, last 7 days" }, { label: "Highest growth", column: "deposits_change_pct", agg: "max", format: "percent", sub: "deposits, one asset" }, { label: "Steepest fall", column: "deposits_change_pct", agg: "min", format: "percent", sub: "deposits, one asset" }],
      panels: [rank("Deposits, now and before", "dumbbell", [col("deposits_7d_usd", "Last 7 days", "usd"), col("deposits_prior_7d_usd", "7 days before", "usd")], "deposits_7d_usd"), rank("Change in deposits", "diverging", [col("deposits_change_pct", "Change", "percent")], "deposits_change_pct"), rank("Change in borrows", "diverging", [col("borrows_change_pct", "Change", "percent")], "borrows_change_pct")],
      callouts: [],
    },
    followups: ["Who deposited the most USDC on Aave this week?", "Aave borrow rates by asset", "Which Aave assets were borrowed the most this week?"],
  };
}
