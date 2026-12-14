/* Checks on the query the writer hands in as its answer, run with the
   question beside it (answer.ts), each sent back to the writer once. A
   question that names a protocol our contract registry lists (Aave,
   Benqi, a DEX, a bridge) is answered from that protocol's contracts; an
   answer for one of the protocols a question names says so; and a value
   column is named by the unit it holds, and a token amount keeps its
   digits. */

import registryData from "@/data/contract-registry.json";
import { FAMILY_LISTS, FAMILY_NAMES } from "./families";
import { AAVE_SLUG, LENDING_NAMES, LENDING_PROTOCOLS, LENDING_TOKENS } from "./lending";
import { DEX_CHAIN_ID, DEX_PROTOCOLS, DEX_TOKENS } from "./protocols";
import { icttNamed } from "./names";
import { FOUND_BY } from "./registry-turn";
import { isFuji, targetOf } from "./target";

/* A question that names a protocol our contract registry lists (Aave,
   Benqi, a DEX, a bridge) is answered from that protocol's contracts. A
   query that reads none of them (by address, by the protocol's slug in
   a shorthand or our tables, or by a name our server defines for one of
   them) answers about something else under the protocol's name. The
   query is read as the writer typed it, so a shorthand counts only with
   its slug. Mainnet C-Chain only, as the registry is. */

interface Listed {
  address: string;
  name: string;
  protocol?: string;
  role?: string;
  active?: boolean;
}
const REGISTRY = registryData as { contracts: Listed[]; protocolSlugs: Record<string, string> };
const LISTED = REGISTRY.contracts.filter((e) => e.protocol && e.active !== false && /^0x[0-9a-f]{40}$/i.test(e.address));
const SLUGS = REGISTRY.protocolSlugs;
const hexOf = (address: string) => address.slice(2).toLowerCase();
const KNOWN = new Set([...LISTED.map((e) => hexOf(e.address)), ...[...DEX_TOKENS, ...LENDING_TOKENS].map((t) => hexOf(t.token))]);
/** names no reader means as a protocol: the chain itself, shared contracts, bots */
const NOT_NAMED = /^(avalanche|infrastructure|unknown dex aggregator)$|\bbot\b|^mev\b/i;
/** protocols named with a common word, taken only as the name is written: "Curve", not "the curve" */
const WORDS = new Set(["curve", "relay", "rain", "socket", "arena", "balancer", "spark", "gamma", "steer", "tundra", "agora", "beefy"]);
/** other names a reader types for a protocol that the registry lists under one name: LFJ was Trader Joe */
const ALIASES: Record<string, readonly string[]> = { "Trader Joe": ["LFJ"], "Blackhole DEX": ["Blackhole"] };
/** the contracts our server names for a query (aave_pool, or a list such as vaults), and the table that holds a protocol's contracts */
const SERVER_NAMES: readonly (readonly [string, readonly string[]])[] = [
  ...Object.entries({ ...LENDING_NAMES, ...FAMILY_NAMES }).flatMap(([name, value]) => (/^unhex\('[0-9a-f]{40}'\)$/.test(value) ? [[name, [value.slice(7, 47)]] as const] : [])),
  ...Object.entries(FAMILY_LISTS),
];
const TABLES: Record<string, string> = Object.fromEntries(Object.keys(LENDING_PROTOCOLS).filter((slug) => slug !== AAVE_SLUG).map((slug) => [slug, "lending_markets"]));
const ROLE_ORDER = ["pool", "factory", "market", "router", "configurator"];
const literal = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** each name a reader may type for a protocol, with the protocols it may mean, the one of that name first: "Aave" is
    also Aave V2, and "LFJ" is Trader Joe (ALIASES) */
let names: { any: RegExp; cased: RegExp; protocols: Map<string, string[]> } | undefined;
function protocolNames() {
  if (names) return names;
  const all = [...new Set(LISTED.map((e) => e.protocol!))].filter((p) => !NOT_NAMED.test(p));
  const protocols = new Map<string, string[]>();
  for (const protocol of all) {
    const slug = SLUGS[protocol];
    for (const form of new Set([protocol, protocol.replace(/\s*\(.*\)\s*$/, ""), ...(ALIASES[protocol] ?? []), ...(slug ? [slug, slug.replace(/-/g, " ")] : [])].map((f) => f.trim()))) {
      if (form.length < 3) continue;
      const key = WORDS.has(form.toLowerCase()) ? form : form.toLowerCase();
      protocols.set(key, [...(protocols.get(key) ?? []), protocol]);
    }
  }
  for (const [key, own] of protocols) {
    const k = key.toLowerCase();
    const longer = all.filter((p) => p.toLowerCase().startsWith(`${k} `));
    const was = own.flatMap((p) => /\(fka ([^)]+)\)/i.exec(p)?.[1] ?? []).filter((w) => all.includes(w));
    const now = all.filter((p) => new RegExp(`\\(fka ${literal(k)}\\)`, "i").test(p));
    protocols.set(key, [...new Set([...own, ...longer, ...was, ...now])]);
  }
  // the longest name first, so "Aave V2" is read before "Aave"
  const alternatives = (keys: string[]) => keys.sort((a, b) => b.length - a.length).map(literal).join("|");
  const keys = [...protocols.keys()];
  const re = (list: string[], flags: string) => new RegExp(`(?<![\\w.-])(?:${alternatives(list)})(?![\\w-])`, flags);
  names = { any: re(keys.filter((k) => k === k.toLowerCase()), "gi"), cased: re(keys.filter((k) => k !== k.toLowerCase()), "g"), protocols };
  return names;
}

/** the protocols a question names, each as the ones its name may mean: from the newest of `questions` that names any,
    so "the dollar value" after "aave deposits" is Aave's */
export function namedIn(questions: readonly string[]): string[][] {
  const { any, cased, protocols } = protocolNames();
  for (const q of questions) {
    const found = [...[...q.matchAll(any)].map((m) => m[0].toLowerCase()), ...[...q.matchAll(cased)].map((m) => m[0])].map((k) => protocols.get(k) ?? []);
    if (found.length) return found;
  }
  return [];
}

/** the shorthands that read every protocol of a family when they take no slug, each as a query opens with it, with
    the family's slugs */
const FAMILIES = [
  { shorthands: { "$lend(": "$LEND(start)", "$liquidations(": "$LIQUIDATIONS(start)", "$debts(": "$DEBTS()", "$markets(": "$MARKETS()" }, slugs: () => Object.keys(LENDING_PROTOCOLS) },
  { shorthands: { "$dex(": "$DEX(start)", "$pools(": "$POOLS()" }, slugs: () => Object.keys(DEX_PROTOCOLS) },
];

/** why a query does not read the protocol its question names, or null. `sql` is the query as the writer typed it (a
    shorthand not written out); `questions` is the question, then the turns before it, newest first. A shorthand with no
    slug reads every protocol of its family, so it counts for a question that names two of them, and for one it does not.
    A question that names ICTT or ICM names chains, not the registry's contracts: Dexalot there is an L1 */
export function protocolScope(sql: string, questions: readonly string[], chainId: number): string | null {
  if (chainId !== DEX_CHAIN_ID || icttNamed(questions[0] ?? "")) return null;
  const text = sql.toLowerCase();
  const addresses = new Set([...text.matchAll(/(?<![0-9a-f])[0-9a-f]{40}(?![0-9a-f])/g)].map((m) => m[0]));
  const groups = namedIn(questions);
  const familyOf = (protocol: string) => FAMILIES.find((f) => f.slugs().includes(SLUGS[protocol] ?? ""));
  // a family the question names two protocols of, read by one of its shorthands with none of its slugs
  const whole = (f: (typeof FAMILIES)[number]) =>
    groups.filter((g) => g.some((p) => familyOf(p) === f)).length >= 2 &&
    Object.keys(f.shorthands).some((x) => text.includes(x)) &&
    !f.slugs().some((slug) => text.includes(`'${slug}'`));
  const readsProtocol = (protocol: string) => {
    const hexes = LISTED.filter((e) => e.protocol === protocol).map((e) => hexOf(e.address));
    const slug = SLUGS[protocol];
    const family = familyOf(protocol);
    if (hexes.some((h) => addresses.has(h))) return true;
    if (slug && (text.includes(`'${slug}'`) || (TABLES[slug] && new RegExp(`\\b${TABLES[slug]}\\b`).test(text)))) return true;
    if (SERVER_NAMES.some(([name, list]) => list.some((hex) => hexes.includes(hex)) && new RegExp(`\\b${name}\\b`).test(text))) return true;
    if (family && whole(family)) return true;
    // a protocol whose contracts the registry does not all list is read by the event that finds them (Yield Yak's Reinvest)
    if (FOUND_BY[protocol] && text.includes(FOUND_BY[protocol])) return true;
    // a DEX's pools are not listed, only its factories: an address the registry and the token lists do not know may be one
    return !!slug && Object.hasOwn(DEX_PROTOCOLS, slug) && [...addresses].some((h) => !KNOWN.has(h));
  };
  const missed = groups.find((group) => group.length > 0 && !group.some(readsProtocol));
  if (!missed) return null;
  const protocol = missed[0];
  const slug = SLUGS[protocol];
  const family = familyOf(protocol);
  const named = groups.map((g) => g[0]).filter((p) => familyOf(p) === family);
  const rank = (role?: string) => ROLE_ORDER.indexOf(role ?? "") + 1 || 99;
  const listed = LISTED.filter((e) => e.protocol === protocol)
    .sort((a, b) => rank(a.role) - rank(b.role))
    .slice(0, 4)
    .map((e) => `${e.address.toLowerCase()} (${e.name})`)
    .join(", ");
  const how =
    family && named.length >= 2
      ? `The question names ${named.join(" and ")}: open the query with ${Object.entries(family.shorthands).find(([x]) => text.includes(x))?.[1] ?? Object.values(family.shorthands)[0]} and no slug, which reads all of them, and keep protocol as a column (or filter protocol IN (${named.map((p) => `'${SLUGS[p]}'`).join(", ")})).`
      : slug && Object.hasOwn(DEX_PROTOCOLS, slug)
        ? `Open it with $DEX(start, '${slug}'), which reads ${protocol}'s pools from its factories in our registry: ${listed}.`
        : slug && Object.hasOwn(LENDING_PROTOCOLS, slug)
          ? `Open it with $LEND(start, '${slug}') for its supplies, withdrawals, borrows and repayments, or with $LIQUIDATIONS, $DEBTS or $MARKETS and '${slug}'. Its contracts in our registry: ${listed}.`
          : `Read its contracts in our registry: ${listed}.`;
  return `the question names ${protocol}, and the query reads none of ${protocol}'s contracts, so its rows are not ${protocol}'s. ${how} Then call render_chart again.`;
}

/** the columns of a query's outer SELECT, each as its expression and its name */
function outerColumns(sql: string): { expr: string; name: string }[] {
  // strings are blanked, so a comma or a word in one splits nothing
  const text = sql.replace(/'(?:[^'\\]|\\.)*'/g, (q) => "'" + " ".repeat(q.length - 2) + "'");
  let depth = 0;
  let select = -1;
  let from = -1;
  const cuts: number[] = [];
  for (let i = 0; i < text.length && from < 0; i++) {
    const c = text[i];
    if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (depth === 0 && /\bSELECT\b/iy.test(text.slice(i, i + 7)) && !/\w/.test(text[i - 1] ?? "")) select = i + 6;
    else if (depth === 0 && select >= 0 && /^FROM\b/i.test(text.slice(i, i + 5)) && !/\w/.test(text[i - 1] ?? "")) from = i;
    else if (depth === 0 && select >= 0 && c === ",") cuts.push(i);
  }
  if (select < 0) return [];
  const end = from < 0 ? text.length : from;
  return [select, ...cuts.filter((c) => c > select && c < end)]
    .map((at, j, all) => sql.slice(at + 1, all[j + 1] ?? end).trim())
    .flatMap((item) => {
      const m = /^([\s\S]*?)\s+AS\s+`?(\w+)`?$/i.exec(item);
      return m ? [{ expr: m[1], name: m[2] }] : [];
    });
}

/** each call of `fn` in an expression: its arguments split at the commas outside parentheses, and where it ends */
function callsOf(expr: string, fn: RegExp): { args: string[]; start: number; end: number }[] {
  const calls: { args: string[]; start: number; end: number }[] = [];
  for (const m of expr.matchAll(new RegExp(`\\b(?:${fn.source})\\s*\\(`, "gi"))) {
    const args: string[] = [];
    let from = (m.index ?? 0) + m[0].length;
    let i = from;
    for (let depth = 1; i < expr.length; i++) {
      const c = expr[i];
      if (c === "(") depth++;
      else if (c === ")" && --depth === 0) break;
      else if (c === "," && depth === 1) {
        args.push(expr.slice(from, i).trim());
        from = i + 1;
      }
    }
    calls.push({ args: [...args, expr.slice(from, i).trim()], start: m.index ?? 0, end: i + 1 });
  }
  return calls;
}
const rounds = (expr: string) => callsOf(expr, /round/).map((c) => c.args);

/** a sumIf of a USD value less another: over no rows a sumIf of a NULL-able value is NULL, and so is the difference */
function nullNet(expr: string): boolean {
  const sums = callsOf(expr, /sumIf/).filter((c) => /^(\w+\.)?(usd|\w+_usd)$/i.test(c.args[0] ?? ""));
  return sums.some((a, i) => sums.slice(i + 1).some((b) => /^\s*-\s*$/.test(expr.slice(a.end, b.start))));
}

/** a token amount: a column of the lending shorthand, or an amount scaled by its decimals */
const TOKEN_AMOUNT = /\b(amount|debt_amount|collateral_amount|supplied|borrowed|reserves|premium)\b|\bpow\s*\(\s*10\s*,|\b1e(6|8|18)\b/i;
/** a value in dollars, or a price */
const IN_USD = /\busd\b|_usd\b|\bprice\b|\bpx\s*\[/i;
/** a column that is a count, a ratio or a rate, even when made from amounts */
const NOT_AN_AMOUNT = /(pct|percent|share|ratio|rate|apy|apr|utili[sz]ation|count|loans|events|txs?)$/i;

/* the P-Chain's nAVAX columns are UInt64, and a whole number times their sum stays UInt64: 100 * sum(weight) wraps past
   UInt64's limit (about 18.4 billion AVAX in nAVAX) once the stake passes 184M AVAX, as the Primary Network's does, and
   ClickHouse returns a wrong figure with no error (2026-10-16: "share of primary network stake on each avalanchego
   version" gave 1.15 a share of 7.37% for 199.5M of 204.6M AVAX) */
const NANO = String.raw`(?:sum|sumIf|max|min|any|argMax|anyLast)\s*\(\s*(?:\w+\.)?(?:weight|delegator_weight|stake_amount|balance|l1_balance|supply|potential_reward|accrued_delegatee_reward|amount)\b`;
const WRAPS = new RegExp(String.raw`(?<![\d.])\b\d+(?![\d.e])\s*\*\s*${NANO}|${NANO}[^()]*(?:\([^()]*\)[^()]*)*\)\s*\*\s*\d+(?![\d.e])`, "i");

/** the multiply WRAPS finds, as the query writes it, its sum's parentheses closed */
function wrapOf(sql: string): string | undefined {
  const m = WRAPS.exec(sql);
  if (!m) return undefined;
  let end = m.index + m[0].length;
  for (let depth = (m[0].match(/\(/g) ?? []).length - (m[0].match(/\)/g) ?? []).length; depth > 0 && end < sql.length; end++) depth += sql[end] === "(" ? 1 : sql[end] === ")" ? -1 : 0;
  return sql.slice(m.index, end).replace(/\s+/g, " ");
}

/** why a value column misstates what it holds, or null. A column named for AVAX made from a USD value or a price in
    dollars (D16's fees_avax held dollars, and the table read it as AVAX), every chain but Fuji; on the mainnet C-Chain,
    whose tables carry token amounts and USD values that may be NULL, a token amount rounded to whole units, which shows a
    small one as 0 (L05n showed Aave's net borrow of -0.13 BTC.b as 0), and a net of two sumIfs of usd, NULL when one
    side has no rows (a replay of L05n showed a net borrow of 3,000 USDt with no USD); on the P-Chain, a sum of nAVAX
    times a whole number, which wraps (WRAPS) */
export function unitName(sql: string, chainId: number): string | null {
  if (isFuji(chainId)) return null;
  const columns = outerColumns(sql);
  const wrong = columns.find((c) => /(^|_)avax$/i.test(c.name) && /\busd\b|\bprice\b|\bpx\s*\[/i.test(c.expr));
  const named = wrong
    ? `${wrong.name} is named for AVAX, and it is made from a value in dollars (usd or a price). Name a value by its unit, _usd for dollars and _avax for AVAX, and make it hold that unit: ${wrong.name.replace(/avax$/i, "usd")} for this one.`
    : "";
  const whole =
    chainId === DEX_CHAIN_ID
      ? columns.find((c) => !IN_USD.test(c.name) && !NOT_AN_AMOUNT.test(c.name) && rounds(c.expr).some(([x, digits]) => (digits === undefined || /^0+$/.test(digits)) && TOKEN_AMOUNT.test(x) && !IN_USD.test(x)))
      : undefined;
  const rounded = whole
    ? `${whole.name} rounds a token amount to whole units, so a small one reads 0 (-0.13 BTC.b showed as 0). Leave a token amount unrounded, since the page shows its significant digits; only a value in dollars rounds, to cents: round(x, 2).`
    : "";
  const wrap = targetOf(chainId).kind === "pchain" ? wrapOf(sql) : undefined;
  const wrapped = wrap
    ? `${wrap} multiplies a sum of nAVAX as a whole number, which wraps past the UInt64 limit at the Primary Network's stake and gives a wrong figure with no error. Make the sum a decimal before the multiply: 100 * (sum(weight) / 1e9), or 100 * toFloat64(sum(weight)).`
    : "";
  const net = chainId === DEX_CHAIN_ID ? columns.find((c) => nullNet(c.expr)) : undefined;
  const netted = net
    ? `${net.name} is one sumIf of usd less another, and a sumIf over no rows is NULL, so it is NULL for an asset with only one of the two actions. Write it as one sum with a sign that is 0 where neither action happened: if(countIf(action IN ('borrow', 'repay')) = 0, 0, sumIf(if(action = 'borrow', usd, -usd), action IN ('borrow', 'repay'))).`
    : "";
  return named || rounded || wrapped || netted ? `${[named, rounded, wrapped, netted].filter(Boolean).join(" ")} Then call render_chart again.` : null;
}

/* ------------------------------------------------------------------ */
/* A network answer's rows hold many chains. Each chain's fees and values
   are in its own native token, and each contract, address and
   transaction is its own chain's, which the page opens it on. */

/** a fee, a value or an amount in a chain's native token */
const NATIVE = /(^|_)(fees?|values?|amounts?)(_|$)|_(native|avax)$/i;
/** a column that names a record */
const RECORD_KEY = /^(tx_hash|address|contract|from_address|to_address|block_number)$/i;

/** whether a column holds native amounts of more than one chain: on the network's rows each is in its own token, so
    no total, extreme or share spans them */
export function ownTokens(column: string, rows: readonly Record<string, unknown>[]): boolean {
  return NATIVE.test(column) && !IN_USD.test(column) && !NOT_AN_AMOUNT.test(column) && new Set(rows.map((r) => String(r.chain_id))).size > 1;
}

/** why a network answer's rows mix chains that cannot be mixed, or null: an amount with no chain beside it adds
    different native tokens, a column named for AVAX holds other chains' tokens, and a record with no chain beside it
    opens on no chain */
export function mixedChains(result: { columns: readonly { name: string }[]; rows: readonly Record<string, unknown>[] }): string | null {
  const names = result.columns.map((c) => c.name);
  const perChain = names.includes("chain_id");
  const amount = names.find((n) => NATIVE.test(n) && !IN_USD.test(n) && !NOT_AN_AMOUNT.test(n));
  if (amount && !perChain)
    return `${amount} adds up amounts of different native tokens: each chain's fees and values are in its own token. Group by chain_id, and return t.chain_id AS chain_id and n.token AS token beside the amount. Then call render_chart again.`;
  const avax = names.find((n) => /(^|_)avax$/i.test(n));
  if (avax && new Set(result.rows.map((r) => String(r.chain_id))).size > 1)
    return `${avax} is named for AVAX, and its rows hold other chains' tokens: name it ${avax.replace(/avax$/i, "native")} and return n.token AS token beside it. Then call render_chart again.`;
  const key = names.find((n) => RECORD_KEY.test(n));
  if (key && !perChain)
    return `the rows name records (${key}) with no chain_id: a contract, an address or a transaction belongs to one chain, and the page opens it there. Return t.chain_id AS chain_id beside it, and group by it. Then call render_chart again.`;
  return null;
}
