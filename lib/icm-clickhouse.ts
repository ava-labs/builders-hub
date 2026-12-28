import l1ChainsData from "@/constants/l1-chains.json";
import { ICMDataPoint } from "@/types/stats";
import { CB58ToHex } from "@avalanche-sdk/client/utils";
import { createPublicClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { avalanche } from "viem/chains";
import { x402Client } from "@x402/core/client";
import { wrapFetchWithPayment } from "@x402/fetch";
import { registerExactEvmScheme } from "@x402/evm/exact/client";
import { toClientEvmSigner } from "@x402/evm";
import { statsApi } from "@/lib/stats-api";
import { runQuery } from "@/lib/explorer-query/clickhouse";
import { redis } from "@/lib/redis";
import { DEDICATED_METRICS_CHAINS, toStatsChainId } from "@/lib/dedicated-stats";
import type { PchainNetwork } from "@/lib/pchain-explorer";

type L1ChainEntry = {
  chainId: string;
  chainName: string;
  chainLogoURI?: string;
  color?: string;
  isTestnet?: boolean;
  blockchainId?: string;
};

const CLICKHOUSE_URL = process.env.CLICKHOUSE_URL || "";
const CLICKHOUSE_PASSWORD = process.env.CLICKHOUSE_PASSWORD || "";
const QUERY_TIMEOUT_MS = 10_000;

// x402 payer wallet: signs USDC transfer authorizations on Avalanche C-Chain
const X402_PAYER_PRIVATE_KEY = process.env.X402_PAYER_PRIVATE_KEY || "";

async function fetchWithTimeout(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs = QUERY_TIMEOUT_MS
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

  try {
    return await fetchFn(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

function createX402Fetch() {
  if (!CLICKHOUSE_URL || !X402_PAYER_PRIVATE_KEY) return null;

  try {
    const account = privateKeyToAccount(X402_PAYER_PRIVATE_KEY as `0x${string}`);
    const publicClient = createPublicClient({ chain: avalanche, transport: http() });
    const signer = toClientEvmSigner(account as Parameters<typeof toClientEvmSigner>[0], publicClient);
    const client = new x402Client();
    registerExactEvmScheme(client, { signer });
    return wrapFetchWithPayment(fetch, client);
  } catch (err) {
    console.warn("[icm-clickhouse] Failed to create x402 fetch client:", err);
    return null;
  }
}

const x402Fetch = createX402Fetch();

async function queryClickHouseX402<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  const proxyUrl = CLICKHOUSE_URL.endsWith("/query") ? CLICKHOUSE_URL : CLICKHOUSE_URL.replace(/\/$/, "") + "/query";

  const response = await fetchWithTimeout(x402Fetch!, proxyUrl, {
    method: "POST",
    headers: { "Content-Type": "text/plain" },
    body: sql,
  });

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ClickHouse x402 proxy query failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const text = (await response.text()).trim();
  if (!text) return [];

  return text.split("\n").map((line) => JSON.parse(line) as T);
}

async function queryClickHouseDirect<T = Record<string, unknown>>(
  sql: string,
  timeoutMs = QUERY_TIMEOUT_MS
): Promise<T[]> {
  if (!CLICKHOUSE_URL) {
    console.warn("[icm-clickhouse] CLICKHOUSE_URL not set; returning empty results");
    return [];
  }

  const url = CLICKHOUSE_URL.endsWith("/") ? CLICKHOUSE_URL : CLICKHOUSE_URL + "/";

  const response = await fetchWithTimeout(fetch, url, {
    method: "POST",
    headers: {
      "X-ClickHouse-User": "readonly",
      "X-ClickHouse-Key": CLICKHOUSE_PASSWORD,
      "X-ClickHouse-Database": "default",
      "Content-Type": "text/plain",
    },
    body: sql,
  }, timeoutMs);

  if (!response.ok) {
    const text = await response.text();
    throw new Error(`ClickHouse direct query failed (${response.status}): ${text.slice(0, 300)}`);
  }

  const text = (await response.text()).trim();
  if (!text) return [];

  return text.split("\n").map((line) => JSON.parse(line) as T);
}

async function queryClickHouse<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  // Temporarily bypass the x402 proxy and read directly from ClickHouse.
  // if (CLICKHOUSE_URL && x402Fetch) {
  //   try {
  //     return await queryClickHouseX402<T>(sql);
  //   } catch (err) {
  //     console.warn("[icm-clickhouse] x402 proxy failed, falling back to direct ClickHouse:", err);
  //   }
  // }
  return queryClickHouseDirect<T>(sql);
}

// ReceiveCrossChainMessage(bytes32,bytes32,address,address,(uint256,address,bytes32,address,uint256,address[],(uint256,address)[],bytes))
const RECEIVE_CROSS_CHAIN_MSG_TOPIC0 = "292EE90BBAF70B5D4936025E09D56BA08F3E421156B6A568CF3C2840D9343E34";

// SendCrossChainMessage(bytes32,bytes32,(uint256,address,bytes32,address,uint256,address[],(uint256,address)[],bytes),(address,uint256))
const SEND_CROSS_CHAIN_MSG_TOPIC0 = "2A211AD4A59AB9D003852404F9C57C690704EE755F3C79D2C2812AD32DA99DF8";

// TeleporterMessenger contract address (binary, for unhex comparison)
const TELEPORTER_ADDRESS_HEX = "253b2784c75e510dD0fF1da844684a1aC0aa5fcf";

interface ChainInfo {
  chainId: string;
  chainName: string;
  chainLogoURI: string;
  color: string;
  isTestnet: boolean;
}

/** the network a flow feed answers for: a message never crosses from one to the other */
export type IcmNetwork = PchainNetwork;

const onNetwork = (c: ChainInfo, network: IcmNetwork) => c.isTestnet === (network === "fuji");

function generateColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  const hue = Math.abs(hash % 360);
  return `hsl(${hue}, 70%, 55%)`;
}

const chainMap: Map<string, ChainInfo> = new Map();
for (const c of l1ChainsData) {
  const typed = c as { chainId: string; chainName: string; chainLogoURI?: string; color?: string; isTestnet?: boolean };
  // Testnets stay in: the dashboard's per-L1 cross-chain card reads Fuji
  // L1s too. A reader of one network filters at its own layer
  // (getChainICMData's "all" and "fuji", the flows' network argument).
  chainMap.set(typed.chainId, {
    chainId: typed.chainId,
    chainName: typed.chainName,
    chainLogoURI: typed.chainLogoURI || "",
    color: typed.color || generateColor(typed.chainName),
    isTestnet: typed.isTestnet === true,
  });
}

function lookupChain(chainId: number | string): ChainInfo | undefined {
  return chainMap.get(String(chainId));
}

// Keyed to the catalog's chainId as written. Most EVM chains carry their
// numeric EVM chain id, but chains the explorer does not index carry their
// CB58 blockchain id instead (omnicoin, 2026-09: ~258K messages a month to
// the C-Chain); a Number() cast turned those into NaN and dropped them.
const blockchainHexToChainId: Map<string, string> = new Map();
for (const c of l1ChainsData) {
  const typed = c as L1ChainEntry;
  if (!typed.blockchainId) continue;
  try {
    const hex = typed.blockchainId.startsWith("0x")
      ? typed.blockchainId.slice(2).toUpperCase()
      : CB58ToHex(typed.blockchainId).slice(2).toUpperCase();
    blockchainHexToChainId.set(hex, String(typed.chainId));
  } catch {
    // Skip entries with unparseable blockchainId
  }
}

interface DailyIncoming {
  chain_id: number;
  day: string;
  incoming_count: number;
}

interface DailyOutgoing {
  chain_id: number;
  day: string;
  outgoing_count: number;
}

interface RawCrossChainFlow {
  dest_chain_id: number;
  source_blockchain_hex: string;
  msg_count: number;
}

interface CrossChainFlow {
  /** the catalog's chainId: numeric EVM id, or CB58 for unindexed chains */
  source_chain_id: string;
  dest_chain_id: number;
  msg_count: number;
}

interface ContractFee {
  day: string;
  fees_paid: string;  // comes as string from ClickHouse (UInt256)
  tx_count: number;
}

interface ICMCacheData {
  dailyIncoming: DailyIncoming[];
  dailyOutgoing: DailyOutgoing[];
  crossChainFlows: CrossChainFlow[];
  contractFees: ContractFee[];
  fetchedAt: number;
}

interface ContractFeesCacheData {
  contractFees: ContractFee[];
  fetchedAt: number;
}

type ContractFeesDataSource = "fresh" | "cache" | "stale-cache" | "empty-fallback";

interface ContractFeesCacheResult {
  cacheData: ContractFeesCacheData;
  dataSource: ContractFeesDataSource;
}

const CACHE_TTL = 4 * 60 * 60 * 1000; // 4 hours

let cache: ICMCacheData | null = null;
let fetchPromise: Promise<ICMCacheData> | null = null;
const contractFeesCacheByKey = new Map<string, ContractFeesCacheData>();
const contractFeesFetchPromises = new Map<string, Promise<ContractFeesCacheResult>>();

function getContractFeesQueryConfig(timeRange = "all"): { cacheKey: string; days?: number } {
  switch (timeRange) {
    case "7d":
      return { cacheKey: "7d", days: 7 };
    case "30d":
      return { cacheKey: "30d", days: 30 };
    case "90d":
      return { cacheKey: "90d", days: 90 };
    case "1y":
      return { cacheKey: "1y", days: 365 };
    case "all":
    default:
      return { cacheKey: "all" };
  }
}

function createEmptyContractFeesCache(): ContractFeesCacheData {
  return {
    contractFees: [],
    fetchedAt: Date.now(),
  };
}

function sqlDailyIncoming(): string {
  return `
    SELECT
      chain_id,
      toDate(block_time) AS day,
      count() AS incoming_count
    FROM raw_logs
    WHERE topic0 = unhex('${RECEIVE_CROSS_CHAIN_MSG_TOPIC0}')
    GROUP BY chain_id, day
    ORDER BY chain_id, day
    FORMAT JSONEachRow
  `;
}

function sqlDailyOutgoing(): string {
  return `
    SELECT
      chain_id,
      toDate(block_time) AS day,
      count() AS outgoing_count
    FROM raw_logs
    WHERE topic0 = unhex('${SEND_CROSS_CHAIN_MSG_TOPIC0}')
      AND address = unhex('${TELEPORTER_ADDRESS_HEX}')
    GROUP BY chain_id, day
    ORDER BY chain_id, day
    FORMAT JSONEachRow
  `;
}

// ReceiveCrossChainMessage: topic2 = sourceBlockchainID (indexed bytes32)
// chain_id = destination chain
function sqlCrossChainFlows(days?: number): string {
  const dayFilter =
    days && Number.isFinite(days) && days > 0
      ? `AND block_time >= now() - INTERVAL ${Math.ceil(days)} DAY`
      : "";

  return `
    SELECT
      chain_id AS dest_chain_id,
      hex(topic2) AS source_blockchain_hex,
      count() AS msg_count
    FROM raw_logs
    WHERE topic0 = unhex('${RECEIVE_CROSS_CHAIN_MSG_TOPIC0}')
      ${dayFilter}
    GROUP BY dest_chain_id, source_blockchain_hex
    ORDER BY msg_count DESC
    FORMAT JSONEachRow
  `;
}

/* Teleporter's fees on the C-Chain: the gas of each transaction sent to the TeleporterMessenger. The stats API
   reads them in one query that scans every C-Chain transaction in the window, and past about a month it times out
   (HTTP 500 after 30 s), which left the AVAX page's ICM fees empty. So the window is read here a calendar month at
   a time through the Query engine's read path (about 7 s a month), two months at a time. A month that ended more
   than a day ago no longer changes, and Redis keeps it 30 days; the current month is read again every 4 hours. A
   month that fails fails the whole read, so no cache keeps a window with a hole in it. */

/** the month of Teleporter's first C-Chain message (2024-03-06), where "all" starts */
const TELEPORTER_SINCE = Date.UTC(2024, 2, 1);
const DAY_MS = 86_400_000;
const MONTH_KEY = "icm:contract-fees:month:v1:";
const CLOSED_MONTH_TTL_S = 30 * 86_400;
const OPEN_MONTH_TTL_S = 4 * 3_600;
/** the months this instance has read or fetched, with when each goes stale, and the reads still running */
const monthFees = new Map<string, { rows: ContractFee[]; until: number }>();
const monthReads = new Map<string, Promise<ContractFee[]>>();

interface FeeMonth {
  key: string;
  from: string;
  to: string;
  closed: boolean;
}

const isoDay = (t: number) => new Date(t).toISOString().slice(0, 10);

/** each calendar month (UTC) from the one that holds start to the current one */
export function feeMonths(start: number, now: number): FeeMonth[] {
  const out: FeeMonth[] = [];
  const first = new Date(start);
  let y = first.getUTCFullYear();
  let m = first.getUTCMonth();
  while (Date.UTC(y, m, 1) <= now) {
    // Date.UTC carries month 12 into the next year's January
    const end = Date.UTC(y, m + 1, 1);
    out.push({ key: `${y}-${String(m + 1).padStart(2, "0")}`, from: isoDay(Date.UTC(y, m, 1)), to: isoDay(end), closed: end + DAY_MS < now });
    [y, m] = m === 11 ? [y + 1, 0] : [y, m + 1];
  }
  return out;
}

function sqlContractFees(month: FeeMonth): string {
  return `
    SELECT
      toString(toDate(block_time)) AS day,
      toString(sum(toUInt256(gas_used) * toUInt256(gas_price))) AS fees_paid,
      count() AS tx_count
    FROM raw_txs
    PREWHERE chain_id = 43114
      AND block_time >= toDateTime('${month.from} 00:00:00')
      AND block_time < toDateTime('${month.to} 00:00:00')
      AND \`to\` = unhex('${TELEPORTER_ADDRESS_HEX}')
    GROUP BY day
    ORDER BY day
  `;
}

/** one month's fees: from this instance's memory, else Redis, else the index; a month already being read is
    shared, so two requests never read it twice */
function feesOfMonth(month: FeeMonth): Promise<ContractFee[]> {
  const hit = monthFees.get(month.key);
  if (hit && hit.until > Date.now()) return Promise.resolve(hit.rows);
  const running = monthReads.get(month.key);
  if (running) return running;
  const read = readMonth(month).finally(() => monthReads.delete(month.key));
  monthReads.set(month.key, read);
  return read;
}

async function readMonth(month: FeeMonth): Promise<ContractFee[]> {
  const ttl = month.closed ? CLOSED_MONTH_TTL_S : OPEN_MONTH_TTL_S;
  const store = await redis();
  const kept = store ? await store.get(MONTH_KEY + month.key).catch(() => null) : null;
  if (kept) {
    try {
      const { rows, at } = JSON.parse(kept) as { rows: ContractFee[]; at: number };
      monthFees.set(month.key, { rows, until: at + ttl * 1000 });
      return rows;
    } catch {
      // a value this code cannot read: the month is read again, and the new value replaces it
    }
  }
  const read = await runQuery(sqlContractFees(month));
  const rows: ContractFee[] = read.rows.map((r) => ({ day: String(r.day), fees_paid: String(r.fees_paid), tx_count: Number(r.tx_count) }));
  const at = Date.now();
  monthFees.set(month.key, { rows, until: at + ttl * 1000 });
  await store?.set(MONTH_KEY + month.key, JSON.stringify({ rows, at }), { EX: ttl }).catch(() => undefined);
  return rows;
}

async function refreshCache(): Promise<ICMCacheData> {
  // One endpoint returns both directions; splitting them back out keeps the
  // shapes the rest of this module already works with.
  const body = await statsApi<{
    days?: { chainId: number; day: string; incoming: number; outgoing: number }[];
  }>("/icm-api/daily", QUERY_TIMEOUT_MS);
  const rows = body?.days ?? [];
  const dailyIncoming: DailyIncoming[] = rows
    .filter((r) => r.incoming > 0)
    .map((r) => ({ chain_id: r.chainId, day: r.day, incoming_count: r.incoming }));
  const dailyOutgoing: DailyOutgoing[] = rows
    .filter((r) => r.outgoing > 0)
    .map((r) => ({ chain_id: r.chainId, day: r.day, outgoing_count: r.outgoing }));

  return {
    dailyIncoming,
    dailyOutgoing,
    crossChainFlows: cache?.crossChainFlows ?? [],
    contractFees: contractFeesCacheByKey.get("all")?.contractFees ?? [],
    fetchedAt: Date.now(),
  };
}

async function fetchCrossChainFlows(days: number): Promise<CrossChainFlow[]> {
  const flowsBody = await statsApi<{
    flows?: { destChainId: number; sourceBlockchainHex: string; messageCount: number }[];
  }>(`/icm-api/flows?days=${days}`, QUERY_TIMEOUT_MS);
  const rawFlows: RawCrossChainFlow[] = (flowsBody?.flows ?? []).map((f) => ({
    dest_chain_id: f.destChainId,
    source_blockchain_hex: f.sourceBlockchainHex,
    msg_count: f.messageCount,
  }));

  const crossChainFlows: CrossChainFlow[] = [];
  for (const row of rawFlows) {
    const sourceChainId = blockchainHexToChainId.get(row.source_blockchain_hex);
    if (sourceChainId === undefined) continue;
    crossChainFlows.push({
      source_chain_id: sourceChainId,
      dest_chain_id: row.dest_chain_id,
      msg_count: Number(row.msg_count),
    });
  }

  return crossChainFlows;
}

async function getICMCacheData(): Promise<ICMCacheData> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL) {
    return cache;
  }

  // Stale cache: return immediately, trigger background refresh
  if (cache) {
    if (!fetchPromise) {
      fetchPromise = refreshCache()
        .then((data) => {
          cache = data;
          return data;
        })
        .catch((err) => {
          console.error("[icm-clickhouse] Background refresh failed:", err);
          return cache!;
        })
        .finally(() => {
          fetchPromise = null;
        });
    }
    return cache;
  }

  // No cache: block and fetch (dedup concurrent)
  if (!fetchPromise) {
    fetchPromise = refreshCache()
      .then((data) => {
        cache = data;
        return data;
      })
      .finally(() => {
        fetchPromise = null;
      });
  }
  return fetchPromise;
}

async function refreshContractFeesCache(days?: number): Promise<ContractFeesCacheData> {
  const now = Date.now();
  const since = days && days > 0 ? Math.max(TELEPORTER_SINCE, now - Math.ceil(days) * DAY_MS) : TELEPORTER_SINCE;
  const months = feeMonths(since, now);
  // two months at a time: the box takes four queries from this user, and other readers share them. Once a month
  // fails, no new month is started: a box that times out gets no more reads from this one
  const read: ContractFee[][] = [];
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < months.length) {
      const i = next++;
      try {
        read[i] = await feesOfMonth(months[i]);
      } catch (e) {
        failed = true;
        throw e;
      }
    }
  };
  await Promise.all([worker(), worker()]);
  const first = isoDay(since);
  return {
    contractFees: read.flat().filter((f) => f.day >= first),
    fetchedAt: now,
  };
}

function startContractFeesRefresh(
  cacheKey: string,
  days?: number
): Promise<ContractFeesCacheResult> {
  const refreshPromise = refreshContractFeesCache(days)
    .then((data) => {
      contractFeesCacheByKey.set(cacheKey, data);
      return {
        cacheData: data,
        dataSource: "fresh" as const,
      };
    })
    .catch((err) => {
      const existing = contractFeesCacheByKey.get(cacheKey);
      if (existing) {
        console.warn(
          "[icm-clickhouse] Contract fees query failed; reusing the last successful contract fees snapshot:",
          err
        );
        return {
          cacheData: existing,
          dataSource: "stale-cache" as const,
        };
      }

      console.warn("[icm-clickhouse] Contract fees query failed with no warm cache:", err);
      return {
        cacheData: createEmptyContractFeesCache(),
        dataSource: "empty-fallback" as const,
      };
    })
    .finally(() => {
      contractFeesFetchPromises.delete(cacheKey);
    });

  contractFeesFetchPromises.set(cacheKey, refreshPromise);
  return refreshPromise;
}

async function getContractFeesCacheData(timeRange = "all"): Promise<ContractFeesCacheResult> {
  const { cacheKey, days } = getContractFeesQueryConfig(timeRange);
  const cached = contractFeesCacheByKey.get(cacheKey);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL) {
    return {
      cacheData: cached,
      dataSource: "cache",
    };
  }

  if (cached) {
    if (!contractFeesFetchPromises.has(cacheKey)) {
      void startContractFeesRefresh(cacheKey, days);
    }
    return {
      cacheData: cached,
      dataSource: "stale-cache",
    };
  }

  const inFlight = contractFeesFetchPromises.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  return startContractFeesRefresh(cacheKey, days);
}

function dayToTimestamp(day: string): number {
  return Math.floor(new Date(day + "T00:00:00Z").getTime() / 1000);
}

interface AggregatedICMDataPoint {
  timestamp: number;
  date: string;
  totalMessageCount: number;
  chainBreakdown: Record<string, number>;
}

export async function getICMStatsData(days: number): Promise<{
  aggregatedData: AggregatedICMDataPoint[];
  icmDataPoints: ICMDataPoint[];
}> {
  const data = await getICMCacheData();
  const cutoff = Date.now() / 1000 - days * 86400;

  // Build per-chain per-day incoming + outgoing → messageCount
  const dayChainMap = new Map<string, Map<string, { incoming: number; outgoing: number }>>();

  for (const row of data.dailyIncoming) {
    const ts = dayToTimestamp(row.day);
    if (ts < cutoff) continue;
    const chain = lookupChain(row.chain_id);
    if (!chain) continue;
    if (!dayChainMap.has(row.day)) dayChainMap.set(row.day, new Map());
    const dayEntry = dayChainMap.get(row.day)!;
    if (!dayEntry.has(chain.chainName)) dayEntry.set(chain.chainName, { incoming: 0, outgoing: 0 });
    dayEntry.get(chain.chainName)!.incoming += Number(row.incoming_count);
  }

  for (const row of data.dailyOutgoing) {
    const ts = dayToTimestamp(row.day);
    if (ts < cutoff) continue;
    const chain = lookupChain(row.chain_id);
    if (!chain) continue;
    if (!dayChainMap.has(row.day)) dayChainMap.set(row.day, new Map());
    const dayEntry = dayChainMap.get(row.day)!;
    if (!dayEntry.has(chain.chainName)) dayEntry.set(chain.chainName, { incoming: 0, outgoing: 0 });
    dayEntry.get(chain.chainName)!.outgoing += Number(row.outgoing_count);
  }

  const aggregatedData: AggregatedICMDataPoint[] = [];
  const icmDataPoints: ICMDataPoint[] = [];

  for (const [day, chains] of dayChainMap.entries()) {
    const timestamp = dayToTimestamp(day);
    const chainBreakdown: Record<string, number> = {};
    let totalMessageCount = 0;
    let totalIncoming = 0;
    let totalOutgoing = 0;

    for (const [chainName, counts] of chains.entries()) {
      // Use only incoming (RECEIVE events) to avoid double-counting.
      // Each cross-chain message generates one SEND on the source chain and
      // one RECEIVE on the destination chain; counting both would double the total.
      chainBreakdown[chainName] = counts.incoming;
      totalMessageCount += counts.incoming;
      totalIncoming += counts.incoming;
      totalOutgoing += counts.outgoing;
    }

    if (totalMessageCount === 0) continue;

    aggregatedData.push({ timestamp, date: day, totalMessageCount, chainBreakdown });
    icmDataPoints.push({
      timestamp,
      date: day,
      messageCount: totalMessageCount,
      incomingCount: totalIncoming,
      outgoingCount: totalOutgoing,
    });
  }

  aggregatedData.sort((a, b) => b.timestamp - a.timestamp);
  icmDataPoints.sort((a, b) => b.timestamp - a.timestamp);

  return { aggregatedData, icmDataPoints };
}

interface ICMFlowData {
  sourceChain: string;
  sourceChainId: string;
  sourceLogo: string;
  sourceColor: string;
  targetChain: string;
  targetChainId: string;
  targetLogo: string;
  targetColor: string;
  messageCount: number;
}

/* The flows of one network. The index holds Fuji's chains beside mainnet's,
   so each flow keeps only when both its ends are catalog chains of the
   network asked for. */
export async function getICMFlowData(days: number, network: IcmNetwork = "mainnet"): Promise<ICMFlowData[]> {
  const crossChainFlows = await fetchCrossChainFlows(days);

  const flows: ICMFlowData[] = [];
  for (const row of crossChainFlows) {
    const src = lookupChain(row.source_chain_id);
    const dst = lookupChain(catalogIdOf(row.dest_chain_id));
    if (!src || !dst || !onNetwork(src, network) || !onNetwork(dst, network)) continue;

    flows.push({
      sourceChain: src.chainName,
      sourceChainId: src.chainId,
      sourceLogo: src.chainLogoURI,
      sourceColor: src.color,
      targetChain: dst.chainName,
      targetChainId: dst.chainId,
      targetLogo: dst.chainLogoURI,
      targetColor: dst.color,
      messageCount: Number(row.msg_count),
    });
  }

  flows.sort((a, b) => b.messageCount - a.messageCount);
  return flows;
}

/* The flows both ways, as the city draws them: each direction counted once,
   as the larger of its sends, on a sender the index holds, and its
   deliveries, on a receiver it holds. With the sender's logs whole its sends
   are the larger, the messages still in flight among them; with its logs
   behind (Blaze's stopped on Sep 22 while it went on sending), its
   deliveries stand in. The sends are one ad-hoc query beside the flows' own;
   when it cannot be read, the deliveries come back alone and say so. */
export interface ICMFlowBothSides extends ICMFlowData {
  countedAs: "sent" | "delivered";
}

// the index's chain IDs where they differ from the catalog's: KiteAI's catalog entry carries its blockchain ID
const catalogIdOfStats = new Map(
  Object.entries(DEDICATED_METRICS_CHAINS)
    .filter(([catalogId, statsId]) => catalogId !== statsId)
    .map(([catalogId, statsId]) => [statsId, catalogId])
);
const catalogIdOf = (statsId: string | number) => catalogIdOfStats.get(String(statsId)) ?? String(statsId);

// the index's chain IDs for a network's senders: the catalog's EVM IDs, KiteAI's by its stats ID
function senderChainIds(network: IcmNetwork): number[] {
  const ids = new Set<number>();
  for (const c of l1ChainsData as L1ChainEntry[]) {
    if ((c.isTestnet === true) !== (network === "fuji")) continue;
    const id = Number(DEDICATED_METRICS_CHAINS[c.chainId] ?? c.chainId);
    if (Number.isSafeInteger(id)) ids.add(id);
  }
  return [...ids];
}

// SendCrossChainMessage: chain_id = the sender, topic2 = destinationBlockchainID; the senders are the network's own
async function fetchSentFlows(days: number, network: IcmNetwork): Promise<{ from: string; to: string; n: number }[]> {
  const r = await runQuery(
    `SELECT chain_id AS src, hex(topic2) AS dest, count() AS n
FROM raw_logs
PREWHERE block_time >= now() - INTERVAL ${Math.ceil(days)} DAY AND chain_id IN (${senderChainIds(network).join(", ")})
WHERE topic0 = unhex('${SEND_CROSS_CHAIN_MSG_TOPIC0}')
GROUP BY src, dest`
  );
  const out: { from: string; to: string; n: number }[] = [];
  for (const row of r.rows) {
    const to = blockchainHexToChainId.get(String(row.dest).toUpperCase());
    if (to !== undefined) out.push({ from: catalogIdOf(String(row.src)), to, n: Number(row.n) || 0 });
  }
  return out;
}

export async function getICMFlowDataBothSides(days: number, network: IcmNetwork = "mainnet"): Promise<{ flows: ICMFlowBothSides[]; complete: boolean }> {
  const [delivered, sent] = await Promise.all([
    fetchCrossChainFlows(days),
    fetchSentFlows(days, network).catch((err) => {
      console.warn("[icm-clickhouse] sent flows unavailable; deliveries alone:", err);
      return null;
    }),
  ]);
  const best = new Map<string, { from: string; to: string; n: number; side: "sent" | "delivered" }>();
  for (const f of delivered) {
    const to = catalogIdOf(f.dest_chain_id);
    best.set(`${f.source_chain_id}>${to}`, { from: f.source_chain_id, to, n: Number(f.msg_count), side: "delivered" });
  }
  for (const f of sent ?? []) {
    const k = `${f.from}>${f.to}`;
    // a tie goes to the sender's side
    if (f.n >= (best.get(k)?.n ?? 0)) best.set(k, { ...f, side: "sent" });
  }
  const flows: ICMFlowBothSides[] = [];
  for (const f of best.values()) {
    const src = lookupChain(f.from);
    const dst = lookupChain(f.to);
    // both ends on the network asked for: the deliveries hold Fuji's receivers too
    if (!src || !dst || !onNetwork(src, network) || !onNetwork(dst, network) || !(f.n > 0)) continue;
    flows.push({
      sourceChain: src.chainName,
      sourceChainId: src.chainId,
      sourceLogo: src.chainLogoURI,
      sourceColor: src.color,
      targetChain: dst.chainName,
      targetChainId: dst.chainId,
      targetLogo: dst.chainLogoURI,
      targetColor: dst.color,
      messageCount: f.n,
      countedAs: f.side,
    });
  }
  flows.sort((a, b) => b.messageCount - a.messageCount);
  return { flows, complete: sent !== null };
}

interface DailyFeeData {
  date: string;
  timestamp: number;
  feesPaid: number;
  txCount: number;
}

export async function getICMContractFeesData(timeRange = "all"): Promise<{
  data: DailyFeeData[];
  totalFees: number;
  lastUpdated: string;
  dataSource: ContractFeesDataSource;
}> {
  const { cacheData, dataSource } = await getContractFeesCacheData(timeRange);

  const dailyData: DailyFeeData[] = cacheData.contractFees.map((row) => ({
    date: row.day,
    timestamp: dayToTimestamp(row.day),
    feesPaid: Number(row.fees_paid),
    txCount: Number(row.tx_count),
  }));

  dailyData.sort((a, b) => a.timestamp - b.timestamp);

  const totalFees = dailyData.reduce((sum, d) => sum + d.feesPaid, 0);

  return {
    data: dailyData,
    totalFees,
    lastUpdated: new Date(cacheData.fetchedAt).toISOString(),
    dataSource,
  };
}

// the index's IDs of the catalog's Fuji chains, the same IDs the Fuji flows read
const fujiChainIds = new Set(senderChainIds("fuji").map(String));

/* One scope's ICM messages per day, newest first, from the days on or after
   cutoffSec. The scope is "all" (mainnet), "fuji", or one chain's ID. The
   index holds both networks' chains: "all" drops the catalog's Fuji chains
   and keeps the IDs the catalog does not know, which are mainnet chains such
   as Lamina1; "fuji" keeps only the catalog's Fuji chains. A day counts its
   deliveries only, so no message counts twice, and a day with none is left
   out. */
export function icmDaysOf(
  incoming: DailyIncoming[],
  outgoing: DailyOutgoing[],
  scope: string,
  cutoffSec: number
): ICMDataPoint[] {
  const scopeId = toStatsChainId(scope);
  const inScope = (chainId: number | string) => {
    const id = String(chainId);
    if (scope === "all") return !fujiChainIds.has(id);
    if (scope === "fuji") return fujiChainIds.has(id);
    return id === scopeId;
  };

  // Aggregate incoming + outgoing per day for the scope
  const dayMap = new Map<string, { incoming: number; outgoing: number }>();
  const dayOf = (day: string) => {
    if (!dayMap.has(day)) dayMap.set(day, { incoming: 0, outgoing: 0 });
    return dayMap.get(day)!;
  };

  for (const row of incoming) {
    if (!inScope(row.chain_id) || dayToTimestamp(row.day) < cutoffSec) continue;
    dayOf(row.day).incoming += Number(row.incoming_count);
  }

  for (const row of outgoing) {
    if (!inScope(row.chain_id) || dayToTimestamp(row.day) < cutoffSec) continue;
    dayOf(row.day).outgoing += Number(row.outgoing_count);
  }

  const result: ICMDataPoint[] = [];
  for (const [day, counts] of dayMap.entries()) {
    if (counts.incoming === 0) continue;

    result.push({
      timestamp: dayToTimestamp(day),
      date: day,
      // Use only incoming (RECEIVE events) to deduplicate cross-chain messages.
      messageCount: counts.incoming,
      incomingCount: counts.incoming,
      outgoingCount: counts.outgoing,
    });
  }

  result.sort((a, b) => b.timestamp - a.timestamp);
  return result;
}

/** the ICM series of a scope: "all" is mainnet, "fuji" is Fuji, any other value one chain (see icmDaysOf) */
export async function getChainICMData(
  chainId: string,
  days: number
): Promise<ICMDataPoint[]> {
  const data = await getICMCacheData();
  return icmDaysOf(data.dailyIncoming, data.dailyOutgoing, chainId, Date.now() / 1000 - days * 86400);
}

/**
 * Sum ICM message counts for the most recent N complete days.
 * Skips today's partial data if present; when data is stale
 * (latest entry is a past day) it treats that as the first complete day.
 */
function sumLatestCompleteDays(
  dataPoints: ICMDataPoint[],
  daysToSum: number
): number {
  const sorted = [...dataPoints].sort((a, b) => b.timestamp - a.timestamp);
  if (sorted.length === 0) return 0;

  const todayStr = new Date().toISOString().split("T")[0];
  const startIndex = sorted[0]?.date === todayStr ? 1 : 0;

  let sum = 0;
  for (let i = startIndex; i < Math.min(startIndex + daysToSum, sorted.length); i++) {
    sum += sorted[i]?.messageCount || 0;
  }
  return sum;
}

export async function getChainICMCount(
  chainId: string,
  daysToSum: number
): Promise<number> {
  const dataPoints = await getChainICMData(chainId, daysToSum + 2);
  return sumLatestCompleteDays(dataPoints, daysToSum);
}
