import 'server-only';
import { NextResponse } from 'next/server';

/*
 * The admin routes (/node_admin/*) of the managed node service, which runs the managed testnet nodes and relayers.
 *
 * A Cloudflare rule in front of the service refuses every path except /ext/bc/ and /explorer/ when the query has no
 * token, and answers with an HTML page (HTTP 403). Every admin URL therefore carries the token of that rule,
 * MANAGED_NODES_WAF_BYPASS_TOKEN. This is not the Quick L1 token. Keep the token out of logs and out of every URL that
 * is stored or shown to a user: the RPC URL of a node (/ext/bc/) needs no token.
 *
 * Routes answer a failed call with 503 and JSON, never 502 or 504: Cloudflare in front of build.avax.network replaces
 * a 502 or 504 from the site with its own page, so the user cannot see the JSON.
 */

// The OCI deployment. One service replaces the prod/staging EC2 pair, so
// previews and production share it. MANAGED_NODES_OVERRIDE still wins locally.
export const MANAGED_NODES_SERVICE_URL = (
  process.env.MANAGED_NODES_OVERRIDE || 'https://managed-nodes.avax.network'
).replace(/\/+$/, '');

/** The default time to wait for an admin call. */
const DEFAULT_TIMEOUT_MS = 30_000;

/** The most characters of the service's own error text that an answer shows. */
const MAX_SERVICE_TEXT = 200;

/**
 * The URL of an admin route, with the WAF token when MANAGED_NODES_WAF_BYPASS_TOKEN is set.
 * Encode each value in `path` before the call.
 */
export function managedNodesAdminUrl(path: `/node_admin/${string}`, params: Record<string, string> = {}): string {
  const query = new URLSearchParams(params);
  const token = process.env.MANAGED_NODES_WAF_BYPASS_TOKEN;
  if (token) query.set('token', token);
  const search = query.toString();
  return `${MANAGED_NODES_SERVICE_URL}${path}${search ? `?${search}` : ''}`;
}

/** A URL without its query, for logs. The query of an admin URL holds the WAF token. */
export function withoutQuery(url: string): string {
  const end = url.search(/[?#]/);
  return end === -1 ? url : url.slice(0, end);
}

/** A text of the service with the WAF token removed: an error text of the service can repeat the URL that it got. */
function withoutToken(text: string): string {
  const token = process.env.MANAGED_NODES_WAF_BYPASS_TOKEN;
  return token ? text.split(token).join('[token]') : text;
}

export type ManagedServiceCode =
  | 'service_not_configured'
  | 'service_unreachable'
  | 'service_blocked'
  | 'service_error'
  | 'service_rejected';

/**
 * A failed call to the managed node service. `status` is the HTTP status that the route answers with: 503, or an
 * upstream status that the route passes through (for example 404 or 429). `message` is safe to show the user.
 */
export class ManagedServiceError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code: ManagedServiceCode,
    readonly upstreamStatus?: number,
  ) {
    super(message);
    this.name = 'ManagedServiceError';
  }
}

/** The error for a server that has no admin password for the service. */
export function serviceNotConfigured(): ManagedServiceError {
  return new ManagedServiceError(
    503,
    'The managed node service is not configured on this server.',
    'service_not_configured',
  );
}

export interface ManagedNodesReply {
  status: number;
  ok: boolean;
  /** True when the body is JSON. An empty body is not JSON. */
  json: boolean;
  /** The parsed body, or undefined when the body is not JSON. */
  data: unknown;
}

/**
 * Sends one admin call and reads the reply. Throws a ManagedServiceError when the server has no admin password, or
 * when the service does not answer (network error or timeout). Any reply comes back, whatever its status.
 */
export async function managedNodesFetch(
  url: string,
  init: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs?: number },
): Promise<ManagedNodesReply> {
  const password = process.env.MANAGED_TESTNET_NODE_SERVICE_PASSWORD;
  if (!password) throw serviceNotConfigured();

  const timeoutMs = init.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let response: Response;
  try {
    response = await fetch(url, {
      method: init.method,
      cache: 'no-store',
      signal: AbortSignal.timeout(timeoutMs),
      // The admin password goes in a header, not the URL, so it stays out of request logs.
      headers: {
        'x-admin-password': password,
        Accept: 'application/json',
        ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch (error) {
    // Log the error name and cause code only: the message of a fetch error can hold the URL, and so the token.
    const timedOut = error instanceof Error && error.name === 'TimeoutError';
    const cause = (error as { cause?: { code?: unknown } } | null)?.cause?.code;
    console.error(
      `[managed-nodes] ${init.method} ${withoutQuery(url)} failed:`,
      timedOut
        ? `no answer in ${timeoutMs / 1000} s`
        : `${error instanceof Error ? error.name : 'error'} ${cause ?? ''}`,
    );
    throw new ManagedServiceError(
      503,
      timedOut
        ? `The managed node service did not answer in ${timeoutMs / 1000} s. Try again in a few minutes.`
        : 'Builder Hub could not connect to the managed node service. Try again in a few minutes.',
      'service_unreachable',
    );
  }

  const text = await response.text().catch(() => '');
  let data: unknown;
  let json = false;
  if (text) {
    try {
      data = JSON.parse(text);
      json = true;
    } catch {
      console.error(
        `[managed-nodes] ${init.method} ${withoutQuery(url)} answered HTTP ${response.status} without JSON:`,
        withoutToken(text).slice(0, 200),
      );
    }
  }
  return { status: response.status, ok: response.ok, json, data };
}

function serviceText(data: unknown): string | null {
  if (!data || typeof data !== 'object') return null;
  const { error, message } = data as { error?: unknown; message?: unknown };
  if (typeof error === 'string' && error.trim()) return error;
  if (typeof message === 'string' && message.trim()) return message;
  return null;
}

/** A service text that is safe to show: one line, no WAF token, at most MAX_SERVICE_TEXT characters. */
function shortServiceText(text: string): string {
  const line = withoutToken(text).replace(/\s+/g, ' ').trim();
  return line.length > MAX_SERVICE_TEXT ? `${line.slice(0, MAX_SERVICE_TEXT - 3)}...` : line;
}

export interface ManagedServiceErrorOptions {
  /** The upstream statuses that the route answers with as they are. Every other failure is 503. */
  passThrough?: number[];
  /**
   * Show the service's own text for a 5xx too. Only node add sets it: the service answers a full L1 (its node limit)
   * with HTTP 500 and that text. The 5xx text of the relayer routes holds Docker commands and their stderr.
   */
  showServerErrorText?: boolean;
}

/**
 * The error for a reply that the route cannot use: a status that is not 2xx, or a body that is not JSON.
 * The message shows the service's own text for a 4xx only (for example its rate limit), shortened. The text of a 5xx
 * can hold internal commands and paths of the service: the server logs it, and the message names the status only.
 */
export function managedServiceError(
  reply: ManagedNodesReply,
  options: ManagedServiceErrorOptions = {},
): ManagedServiceError {
  const upstream = reply.status;
  if (!reply.json && upstream === 403) {
    return new ManagedServiceError(
      503,
      'A firewall in front of the managed node service refused the request (HTTP 403). Your input did not cause this. Try again later.',
      'service_blocked',
      upstream,
    );
  }
  const status = options.passThrough?.includes(upstream) ? upstream : 503;
  const rejected = upstream >= 400 && upstream < 500;
  const code: ManagedServiceCode = rejected ? 'service_rejected' : 'service_error';
  if (!reply.json) {
    return new ManagedServiceError(
      status,
      `The managed node service answered HTTP ${upstream} without JSON. Try again in a few minutes.`,
      code,
      upstream,
    );
  }
  const said = serviceText(reply.data);
  const show = said !== null && (rejected || options.showServerErrorText === true);
  if (said !== null && !show) {
    console.error(`[managed-nodes] the service answered HTTP ${upstream}:`, withoutToken(said).slice(0, 500));
  }
  return new ManagedServiceError(
    status,
    show
      ? `${shortServiceText(said)} (managed node service, HTTP ${upstream})`
      : `The managed node service answered HTTP ${upstream}. Try again in a few minutes.`,
    code,
    upstream,
  );
}

/** Sends one admin call and returns its JSON body. Any reply other than a 2xx with JSON throws a ManagedServiceError. */
export async function managedNodesAdmin<T = unknown>(
  url: string,
  init: { method: 'GET' | 'POST' | 'PUT' | 'DELETE'; body?: unknown; timeoutMs?: number },
  options: ManagedServiceErrorOptions = {},
): Promise<T> {
  const reply = await managedNodesFetch(url, init);
  if (!reply.ok || !reply.json) throw managedServiceError(reply, options);
  return reply.data as T;
}

/** The JSON answer for a ManagedServiceError. Clients show `message`, then `error`. */
export function managedServiceErrorResponse(error: ManagedServiceError): NextResponse {
  console.error(`[managed-nodes] ${error.code} (upstream HTTP ${error.upstreamStatus ?? 'none'}): ${error.message}`);
  return NextResponse.json(
    { error: error.message, message: error.message, code: error.code },
    { status: error.status },
  );
}
