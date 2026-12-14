import registryData from "@/data/contract-registry.json";
import type { App, AppSource } from "../../apps-list";

interface Entry {
  address: string;
  protocol?: string;
  active?: boolean;
}

const contracts = (registryData as { contracts: Entry[] }).contracts;
const ADDRESS = /^0x[0-9a-f]{40}$/;
const seen = new Set<string>();

/** a contract app's addresses (no 0x) from the registry, each under the first app that lists it; none for an account app */
export const addressesOf = (() => {
  const by = new Map<string, string[]>();
  return (app: App): string[] => {
    if (!by.has(app.name)) {
      by.set(
        app.name,
        app.source.kind !== "contracts"
          ? []
          : contracts.flatMap((e) => {
              const a = e.address.toLowerCase();
              if (e.active === false || !e.protocol || !(app.source as { protocols: readonly string[] }).protocols.includes(e.protocol) || !ADDRESS.test(a) || seen.has(a)) return [];
              seen.add(a);
              return [a.slice(2)];
            }),
      );
    }
    return by.get(app.name)!;
  };
})();

/** the last 14 whole days, the window every app card reads */
export const WINDOW = "block_time >= toStartOfDay(now()) - INTERVAL 14 DAY AND block_time < toStartOfDay(now())";

/** an account app's accounts: `accts` (acct, created), read from its registry's creation events */
export function accountsCte(s: Extract<AppSource, { kind: "accounts" }>): string {
  return `accts AS (SELECT substring(topic2, 13, 20) AS acct, min(block_time) AS created FROM raw_logs WHERE chain_id = 43114 AND block_time >= '${s.since}' AND address = unhex('${s.registry}') AND topic0 IN (${s.created.map((t) => `unhex('${t}')`).join(", ")}) GROUP BY acct)`;
}

/** an account's address in a log's topic */
export const isAccount = (col: string) => `substring(${col}, 13, 20) IN (SELECT acct FROM accts)`;

/** the change in a figure between two windows, in percent */
export const change = (now: string, before: string) => `round(100 * (${now} - ${before}) / nullIf(${before}, 0), 1)`;

/** a daily column's last 7 whole days, the 7 before them, and the change: `<name>_7d`, `<name>_prior_7d`, `<name>_change_pct` */
export const win = (column: string, name: string, day = "t") => [
  `sumIf(${column}, ${day} >= toDate(now()) - 7) OVER () AS ${name}_7d`,
  `sumIf(${column}, ${day} < toDate(now()) - 7) OVER () AS ${name}_prior_7d`,
  `${change(`${name}_7d`, `${name}_prior_7d`)} AS ${name}_change_pct`,
];

/** the 14 whole days before today, as a shorthand's start and end */
export const DAYS14 = "toStartOfDay(now()) - INTERVAL 14 DAY, toStartOfDay(now())";
