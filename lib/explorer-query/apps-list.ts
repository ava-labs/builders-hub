import type { Glyph } from "./examples";

/* The apps the Query page lets a reader explore by name. Descriptors only, so the page can import them; the SQL is
   built on the server (fixed/apps/). To add an app: add an entry here. To give a busy app its own detail cards, list
   them in `details` and write them in fixed/apps/<app>.ts (see ethena-pay.ts), then register them in fixed/apps/index.ts. */

/** where an app's activity is read from */
export type AppSource =
  /** calls to the contracts the registry lists under these protocol names */
  | { kind: "contracts"; protocols: readonly string[] }
  /** accounts a registry creates for its users: activity is the events the accounts emit. `created` are the registry's
      creation events (topic0, no 0x), the new account in topics[2]; `since` is its first day */
  | { kind: "accounts"; registry: string; created: readonly string[]; since: string };

export interface App {
  /** what a question calls it */
  name: string;
  source: AppSource;
  /** the standard card's drawing before its figures load */
  glyph: Glyph;
  /** detail cards beyond the standard one, each a question with its own fixed answer */
  details?: readonly { q: string; hint: string; glyph: Glyph }[];
}

export const appQuestion = (name: string) => `${name} weekly activity`;

export const ETHENA_PAY_EARN_QUESTION = "Ethena Pay Earn deposits";
export const ETHENA_PAY_CASHBACK_QUESTION = "Ethena Pay cashback";

export const AAVE_FLOWS_QUESTION = "Aave deposits and borrows";
export const AAVE_LIQUIDATIONS_QUESTION = "Aave liquidations";
export const AAVE_ASSETS_QUESTION = "Aave assets";
export const PHARAOH_VOLUME_QUESTION = "Pharaoh volume and fees";
export const PHARAOH_POOLS_QUESTION = "Pharaoh pools";

export const APPS: readonly App[] = [
  {
    name: "Aave",
    glyph: "line",
    source: { kind: "contracts", protocols: ["Aave"] },
    details: [
      { q: AAVE_FLOWS_QUESTION, hint: "Money in and out of the markets, and net deposits", glyph: "stack" },
      { q: AAVE_LIQUIDATIONS_QUESTION, hint: "Debt repaid and collateral seized", glyph: "bars" },
      { q: AAVE_ASSETS_QUESTION, hint: "Which assets gained or lost", glyph: "donut" },
    ],
  },
  {
    name: "Pharaoh",
    glyph: "area",
    source: { kind: "contracts", protocols: ["Pharaoh", "Pharaoh Exchange"] },
    details: [
      { q: PHARAOH_VOLUME_QUESTION, hint: "Swap volume, traders and fees, per day", glyph: "scatter" },
      { q: PHARAOH_POOLS_QUESTION, hint: "Which pools gained or lost", glyph: "hbar" },
    ],
  },
  {
    name: "Ethena Pay",
    glyph: "line",
    source: {
      kind: "accounts",
      registry: "ac66ca9a79fb0d3c64cba44cd29610cd58602d6f",
      created: ["26894cd0aa4e77862bb98a9a46a9ff691846b052f0695e107d3cab1788865184", "4c35b713f0d2330199e6e15fa5381c737a9c83f5bc0c9eeb4804a2d71d585d3c"],
      since: "2026-06-10",
    },
    details: [
      { q: ETHENA_PAY_EARN_QUESTION, hint: "USDe saved and pUSDe queued to redeem", glyph: "stack" },
      { q: ETHENA_PAY_CASHBACK_QUESTION, hint: "AVAX paid to card accounts", glyph: "scatter" },
    ],
  },
];
