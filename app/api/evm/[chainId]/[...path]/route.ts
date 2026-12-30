import { NextRequest, NextResponse } from "next/server";
import { EVM_API_BASE } from "@/lib/evm-explorer";
import { toStatsChainId } from "@/lib/dedicated-stats";
import { BAD_PATH, upstreamPath } from "@/lib/explorer-proxy-path";
import { softStatus } from "@/lib/explorer-soft-status";

// Server-side proxy to the EVM chain explorer API (plain HTTP on an IP). The
// browser calls same-origin `/api/evm/{chainId}/{...}`; this handler fetches
// `${EVM_API_BASE}/evm-api/{chainId}/{...}` server-side, sidestepping CORS and
// the HTTPS→HTTP mixed-content block. Mirrors app/api/pchain/[network]/[...path].
//
// Keyed on chainId (not network) because /evm-api is chain-scoped: the layout
// resolves (network, slug) → chainId from l1-chains.json and the client passes
// the numeric id straight through.

export const dynamic = "force-dynamic";

const REQUEST_TIMEOUT_MS = 8000;
// An address's tx list is a cold ClickHouse read the first time: 1 to 30 s for a busy address. Past the 8 s cap
// the page asked again from the start, up to three times. The longer cap stays under the page's 15 s read deadline
// (usePolledJson), with room for the proxy itself, so a read of up to 12 s now answers on the first try.
const ADDRESS_TXS_TIMEOUT_MS = 12_000;
// Live data (lists, stats, addresses)
const CACHE_CONTROL = "public, max-age=3, s-maxage=3, stale-while-revalidate=10";
const FAST_CACHE_CONTROL = "public, max-age=0, s-maxage=1";
const FAST_CHAINS = new Set(["43114"]);
// block/{id} is final at acceptance — once the upstream returns a 200 the
// payload never changes, so cache hard and spare the origin box. tx/{hash} is
// final only when stats-api marks it immutable: before the indexer covers its
// block, the logs and internal txns may not be in yet.
const IMMUTABLE_CACHE_CONTROL =
  "public, max-age=3600, s-maxage=86400, stale-while-revalidate=604800";
// The tokens an address has moved: ClickHouse reads its whole history for them, up to 10 million rows. The list only
// grows, and the page adds the tokens of the newest transfers itself, so a copy some minutes old serves it as well.
const ADDRESS_TOKENS_CACHE_CONTROL = "public, max-age=60, s-maxage=600, stale-while-revalidate=600";

function cacheControlFor(resource: string, chainId: string, query: URLSearchParams, upstreamCC: string): string {
  if (resource.startsWith("block/")) return IMMUTABLE_CACHE_CONTROL;
  if (resource.startsWith("tx/") && upstreamCC.includes("immutable")) return IMMUTABLE_CACHE_CONTROL;
  if (/^address\/[^/]+\/tokens$/.test(resource)) return ADDRESS_TOKENS_CACHE_CONTROL;
  // The newest transactions are polled every 5 s (a chain's home and its
  // live list). With stale-while-revalidate each poll got the copy the poll
  // before had asked for, 3 to 5 s old: one poll behind. A page of older
  // ones (`before`) keeps the longer cache.
  if (resource === "txs" && !query.has("before")) return FAST_CACHE_CONTROL;
  return FAST_CHAINS.has(chainId) ? FAST_CACHE_CONTROL : CACHE_CONTROL;
}

async function fetchWithTimeout(url: string, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // cache: "no-store"
    // we actually want CDN layer cached via the response headers
    return await fetch(url, { cache: "no-store", signal: controller.signal, headers: { accept: "application/json" } });
  } finally {
    clearTimeout(id);
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ chainId: string; path?: string[] }> },
) {
  const { chainId, path } = await params;

  const upstreamChainId = toStatsChainId(chainId);

  if (!/^\d+$/.test(upstreamChainId)) {
    return NextResponse.json({ error: `invalid chainId '${chainId}'` }, { status: 400 });
  }

  const resource = upstreamPath(path);
  if (resource === null) return NextResponse.json(BAD_PATH.body, BAD_PATH.init);
  const search = req.nextUrl.search; // forward ?limit=, ?before=, ?q=, …
  const upstream = `${EVM_API_BASE}/evm-api/${upstreamChainId}/${resource}${search}`;

  try {
    const res = await fetchWithTimeout(upstream, /^address\/[^/]+\/txs$/.test(resource) ? ADDRESS_TXS_TIMEOUT_MS : REQUEST_TIMEOUT_MS);
    const body = await res.text();
    // Pass through status + body; attach cache headers only on success. A
    // miss or an upstream error comes back soft to a read that asks.
    return new NextResponse(
      body,
      softStatus(req, res.status, {
        "content-type": res.headers.get("content-type") ?? "application/json",
        ...(res.ok ? { "cache-control": cacheControlFor(resource, upstreamChainId, req.nextUrl.searchParams, res.headers.get("cache-control") ?? "") } : {}),
      }),
    );
  } catch (err) {
    const aborted = err instanceof DOMException && err.name === "AbortError";
    return NextResponse.json(
      { error: aborted ? "explorer API timeout" : "explorer API unreachable" },
      softStatus(req, 504),
    );
  }
}
