import 'server-only';
import { NextResponse } from 'next/server';

/** The time to wait for the quick-l1 service. POST /deploy answers at once; the job runs in the background. */
const QUICK_L1_TIMEOUT_MS = 20_000;

// Body only types the reply for the route: the JSON is {error, message, code}.
function quickL1Error<Body>(message: string, code: 'quick_l1_unreachable' | 'quick_l1_error'): NextResponse<Body> {
  return new NextResponse<Body>(JSON.stringify({ error: message, message, code }), {
    status: 503,
    headers: { 'content-type': 'application/json' },
  });
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Sends one request to the quick-l1 service and gives its JSON reply to the browser, with the same status.
 *
 * A failure is 503 with JSON {error, message, code}. The route never answers 502 or 504: Cloudflare in front of
 * build.avax.network replaces those with its own page, so the user cannot see the JSON. `rewrite` can change the
 * text of the reply before it goes to the browser.
 */
export async function forwardToQuickL1<Body>(
  url: string,
  init: RequestInit,
  rewrite: (text: string) => string = (text) => text,
): Promise<NextResponse<Body>> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(QUICK_L1_TIMEOUT_MS) });
  } catch (error) {
    // Log the error name only: the message of a fetch error can hold the URL, and the URL holds the WAF token.
    console.error('[quick-l1] request failed:', error instanceof Error ? error.name : 'error');
    return quickL1Error('The Quick L1 service did not answer. Try again in a few minutes.', 'quick_l1_unreachable');
  }
  const text = await res.text().catch(() => '');
  if (res.status === 502 || res.status === 504 || !isJson(text)) {
    console.error(`[quick-l1] HTTP ${res.status} reply that the browser cannot use:`, text.slice(0, 200));
    return quickL1Error(
      `The Quick L1 service answered HTTP ${res.status}. Try again in a few minutes.`,
      'quick_l1_error',
    );
  }
  return new NextResponse<Body>(rewrite(text), {
    status: res.status,
    headers: { 'content-type': res.headers.get('content-type') ?? 'application/json' },
  });
}
