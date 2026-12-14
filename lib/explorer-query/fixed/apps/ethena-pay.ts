import type { Fixed } from "../../fixed";
import { APPS, ETHENA_PAY_CASHBACK_QUESTION, ETHENA_PAY_EARN_QUESTION } from "../../apps-list";
import { WINDOW, accountsCte, isAccount, win } from "./sources";
import { panel, series, stat } from "./visual";

/* Ethena Pay's detail cards, beside its standard one: what its accounts put into Earn, and the AVAX cashback paid to
   them. The template for an app's own cards: constants for what is read, one function for each question. Read from
   the C-Chain: a deposit and a redemption request on Earn, and the payout Safe's internal transfers. Not run against
   the index when written. */
const source = APPS.find((a) => a.name === "Ethena Pay")!.source;
if (source.kind !== "accounts") throw new Error("Ethena Pay is an account app");
const accts = accountsCte(source);
const mine = isAccount;

/** USDe and pUSDe, the Earn vault (an Upshift vault: USDe goes in, pUSDe is minted to the account), and the Safe that
    pays cashback, which sends AVAX to many accounts in one transaction */
const USDE = "5d3a1ff2b6bab83b63cd9ad0787074081a52ef34";
const PUSDE = "cb5c7b865da0867769c1263dc80088d93fd3fb79";
const VAULT = "6aab14c53980b9aa1ce632a7e46a6e5e62e60f55";
const PAYOUT_SAFE = "37dea6fe8bc3d8d8c47fa3dac98c39a88585a71d";
const TRANSFER = "ddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

const D14 = WINDOW;
const line = series;


/** what the accounts put into Earn and ask out of it, per day */
export function ethenaPayEarn(): Fixed {
  const toVault = (token: string) => `address = unhex('${token}') AND topic0 = unhex('${TRANSFER}') AND ${mine("topic1")} AND substring(topic2, 13, 20) = unhex('${VAULT}')`;
  const daily =
    `SELECT t, sum(deposits) AS deposits, sum(depositors) AS depositors, sum(deposited_usde) AS deposited_usde, sum(redemptions) AS redemptions, sum(queued_pusde) AS queued_pusde FROM (` +
    `SELECT toDate(block_time) AS t, count() AS deposits, uniqExact(substring(topic1, 13, 20)) AS depositors, sum(toFloat64(reinterpretAsUInt256(reverse(substring(data, 1, 32))))) / 1e18 AS deposited_usde, 0 AS redemptions, 0 AS queued_pusde FROM raw_logs WHERE chain_id = 43114 AND ${D14} AND ${toVault(USDE)} GROUP BY t ` +
    `UNION ALL SELECT toDate(block_time) AS t, 0, 0, 0, count(), sum(toFloat64(reinterpretAsUInt256(reverse(substring(data, 1, 32))))) / 1e18 FROM raw_logs WHERE chain_id = 43114 AND ${D14} AND ${toVault(PUSDE)} GROUP BY t) GROUP BY t`;
  const sql = `WITH ${accts} SELECT t, deposits, depositors, deposited_usde, redemptions, queued_pusde, ${[...win("deposited_usde", "deposit"), ...win("queued_pusde", "queued")].join(", ")} FROM (${daily}) ORDER BY t\nLIMIT 2000`;
  return {
    q: ETHENA_PAY_EARN_QUESTION,
    title: "Ethena Pay Earn deposits",
    note: "Ethena Pay Earn is a vault that takes USDe from card accounts and gives back pUSDe. A deposit is USDe going from an Ethena Pay account to the vault. A redemption request is pUSDe going from an account to the vault, counted in pUSDe (worth a little over 1 USDe each), and the USDe is paid out later. Depositors per day count each account once a day. The change compares the last 7 whole days with the 7 before.",
    sql,
    chart: { kind: "bar", x: "t", series: [{ column: "deposited_usde", label: "USDe deposited", unit: "USDe" }, { column: "queued_pusde", label: "pUSDe to redeem", unit: "pUSDe" }] },
    drill: { sql: `WITH ${accts} SELECT block_time AS t, block_number, concat('0x', hex(transaction_hash)) AS tx_hash, lower(concat('0x', hex(substring(topic1, 13, 20)))) AS from_address, if(address = unhex('${USDE}'), 'deposit', 'redemption request') AS kind, toFloat64(reinterpretAsUInt256(reverse(substring(data, 1, 32)))) / 1e18 AS amount FROM raw_logs WHERE chain_id = 43114 AND ${D14} AND toDate(block_time) = {{t}} AND (${toVault(USDE)} OR ${toVault(PUSDE)}) ORDER BY block_time DESC LIMIT 50`, title: "Ethena Pay Earn deposits and requests on {{t}}" },
    visual: {
      stats: [stat("Deposit growth", "deposit_change_pct", "percent", "week on week"), stat("USDe deposited", "deposit_7d", "compact", "last 7 days"), stat("Redemption growth", "queued_change_pct", "percent", "week on week"), stat("pUSDe to redeem", "queued_7d", "compact", "last 7 days")],
      panels: [panel("USDe deposited per day", "bar", [line("deposited_usde", "USDe deposited", "bar")], "full"), panel("Depositors per day", "line", [line("depositors", "Depositors", "line")], "half"), panel("pUSDe to redeem per day", "bar", [line("queued_pusde", "pUSDe to redeem", "bar")], "half")],
      callouts: [],
    },
    followups: ["Largest Ethena Pay Earn deposits this week", "Ethena Pay Earn deposits per day since launch", "Which accounts deposited the most into Earn this week?"],
  };
}

/** the AVAX the payout Safe sends to accounts, per day */
export function ethenaPayCashback(): Fixed {
  const paid = `\`from\` = unhex('${PAYOUT_SAFE}') AND tx_success AND call_type = 'CALL' AND toFloat64(value) > 0 AND \`to\` IN (SELECT toFixedString(acct, 20) FROM accts)`;
  const daily = `SELECT toDate(block_time) AS t, count() AS payouts, uniqExact(\`to\`) AS accounts_paid, sum(toFloat64(value)) / 1e18 AS cashback_avax, cashback_avax / accounts_paid AS avg_avax FROM raw_traces WHERE chain_id = 43114 AND ${D14} AND ${paid} GROUP BY t`;
  const sql = `WITH ${accts} SELECT t, payouts, accounts_paid, cashback_avax, avg_avax, ${[...win("cashback_avax", "cashback"), ...win("payouts", "payouts")].join(", ")} FROM (${daily}) ORDER BY t\nLIMIT 2000`;
  return {
    q: ETHENA_PAY_CASHBACK_QUESTION,
    title: "Ethena Pay cashback",
    note: "Ethena Pay pays card cashback in AVAX, in a daily batch. This counts the AVAX that the payout Safe (the contract that sends AVAX to many accounts in one transaction) paid into Ethena Pay accounts, per day. The Safe's other moves, such as treasury transfers, are left out because only transfers to accounts count. The change compares the last 7 whole days with the 7 before.",
    sql,
    chart: { kind: "bar", x: "t", series: [{ column: "cashback_avax", label: "Cashback", unit: "AVAX" }, { column: "accounts_paid", label: "Accounts paid", unit: "accounts" }] },
    drill: { sql: `WITH ${accts} SELECT block_time AS t, block_number, concat('0x', hex(tx_hash)) AS tx_hash, lower(concat('0x', hex(\`to\`))) AS to_address, toFloat64(value) / 1e18 AS cashback_avax FROM raw_traces WHERE chain_id = 43114 AND ${D14} AND toDate(block_time) = {{t}} AND ${paid} ORDER BY block_time DESC LIMIT 50`, title: "Ethena Pay cashback paid on {{t}}" },
    visual: {
      stats: [stat("Cashback growth", "cashback_change_pct", "percent", "week on week"), stat("AVAX paid", "cashback_7d", "avax", "last 7 days"), stat("Payout growth", "payouts_change_pct", "percent", "week on week"), stat("Most accounts paid", "accounts_paid", "compact", "in one day")],
      panels: [panel("AVAX paid per day", "bar", [line("cashback_avax", "Cashback", "bar", "avax")], "full"), panel("Accounts paid per day", "line", [line("accounts_paid", "Accounts paid", "line")], "half"), panel("Average paid per account", "line", [line("avg_avax", "Average", "line", "avax")], "half")],
      callouts: [],
    },
    followups: ["Largest Ethena Pay cashback payouts this week", "Ethena Pay cashback per day since launch", "How many accounts got cashback in the last 7 days?"],
  };
}
