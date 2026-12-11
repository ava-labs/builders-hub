import type { Fixed } from "../../fixed";
import { appQuestion, type App } from "../../apps-list";
import { WINDOW, accountsCte, addressesOf, change } from "./sources";
import { panel, series, stat } from "./visual";

/* The standard app card: an app's transactions and users per day over the last 14 whole days, with the last 7 against
   the 7 before. One generator for every app: each source gives `app` (block_time, block_number, tx, user), the rows
   the card counts, and the rest is shared. */

const RECENT = "block_time >= toStartOfDay(now()) - INTERVAL 7 DAY";
const PRIOR = "block_time < toStartOfDay(now()) - INTERVAL 7 DAY";

/** the WITH of an app's rows: calls to its contracts, or the events its accounts emit */
function rows(app: App): { with: string; noun: string; note: string } {
  const s = app.source;
  if (s.kind === "contracts") {
    const to = addressesOf(app).map((a) => `toFixedString(unhex('${a}'), 20)`).join(", ");
    return {
      with: `app AS (SELECT block_time, block_number, hash AS tx, \`from\` AS user FROM raw_txs WHERE chain_id = 43114 AND ${WINDOW} AND \`to\` IN (${to}))`,
      noun: "Senders",
      note: `Calls to ${app.name}'s public contracts in the contract registry. Calls that reach ${app.name} through a router or another contract are not counted.`,
    };
  }
  return {
    with: `${accountsCte(s)}, app AS (SELECT block_time, block_number, transaction_hash AS tx, address AS user FROM raw_logs WHERE chain_id = 43114 AND ${WINDOW} AND address IN (SELECT toFixedString(acct, 20) FROM accts))`,
    noun: "Accounts",
    note: `${app.name} gives each user an account, which its registry creates. A transaction counts when one of those accounts emits an event in it. Users are the accounts that did.`,
  };
}

export function standardFixed(app: App): Fixed {
  const r = rows(app);
  const users = (when: string) => `(SELECT uniqExactIf(user, ${when}) FROM app)`;
  const sql =
    `WITH ${r.with} SELECT t, txs, users, sumIf(txs, t >= toDate(now()) - 7) OVER () AS txs_7d, sumIf(txs, t < toDate(now()) - 7) OVER () AS txs_prior_7d, ${change("txs_7d", "txs_prior_7d")} AS txs_change_pct, ` +
    `${users(RECENT)} AS users_7d, ${users(PRIOR)} AS users_prior_7d, ${change("users_7d", "users_prior_7d")} AS users_change_pct FROM (SELECT toDate(block_time) AS t, uniqExact(tx) AS txs, uniqExact(user) AS users FROM app GROUP BY t) ORDER BY t\nLIMIT 2000`;
  return {
    q: appQuestion(app.name),
    title: `${app.name} weekly activity`,
    note: `${r.note} Per day for the last 14 whole days; the change compares the last 7 whole days with the 7 before them.`,
    sql,
    chart: { kind: "bar", x: "t", series: [{ column: "txs", label: "Transactions", unit: "txs" }, { column: "users", label: r.noun, unit: "addresses" }] },
    drill: { sql: `WITH ${r.with} SELECT block_time AS t, block_number, concat('0x', hex(tx)) AS tx_hash, lower(concat('0x', hex(user))) AS from_address FROM app WHERE toDate(block_time) = {{t}} ORDER BY block_time DESC LIMIT 50`, title: `${app.name} transactions on {{t}}` },
    visual: {
      stats: [stat("Transaction growth", "txs_change_pct", "percent", "week on week"), stat("Transactions", "txs_7d", "compact", "last 7 days"), stat(`${r.noun === "Senders" ? "Sender" : "Account"} growth`, "users_change_pct", "percent", "week on week"), stat(r.noun, "users_7d", "compact", "last 7 days")],
      panels: [panel("Transactions per day", "bar", [series("txs", "Transactions", "bar")], "half"), panel(`${r.noun} per day`, "line", [series("users", r.noun, "line")], "half")],
      callouts: [],
    },
    followups: [`${app.name} transactions per hour over the last 7 days`, `Who used ${app.name} the most in the last 7 days?`, `${app.name} new ${r.noun.toLowerCase()} per day this month`],
  };
}
