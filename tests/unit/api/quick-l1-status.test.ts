import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

/* The status route asks the deploy service for one job, with the service's secret. The job ID is one path segment
   there, so an ID that could name another path is answered as a job that does not exist, with no call. */

vi.mock('@/app/api/managed-testnet-nodes/utils', () => ({ getUserId: async () => ({ userId: 'me', error: null }) }));

import { GET } from '@/app/api/quick-l1/status/[jobId]/route';

const fetchMock = vi.fn();
const get = (jobId: string) => GET(new NextRequest('http://localhost/api/quick-l1/status/x'), { params: Promise.resolve({ jobId }) });

beforeEach(() => {
  vi.stubEnv('QUICK_L1_SERVICE_URL', 'https://deploy.example');
  vi.stubEnv('QUICK_L1_INTERNAL_SECRET', 'test-secret');
  fetchMock.mockReset().mockImplementation(async () => new Response('{"status":"running"}', { status: 200, headers: { 'content-type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('GET /api/quick-l1/status/:jobId', () => {
  it('asks the service for a job by its ID', async () => {
    expect((await get('job_abc123-def')).status).toBe(200);
    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe('/status/job_abc123-def');
  });

  it('answers 404 to an ID that is not one path segment, and sends the secret nowhere', async () => {
    for (const id of ['x/../../openapi.json', '..', 'a\\b', 'a/b', 'x'.repeat(129)]) expect((await get(id)).status, id).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('leaves an address inside the cluster out of a failed step', async () => {
    fetchMock.mockImplementation(
      async () => Response.json({ status: 'failed', error: 'no answer from http://node-api.managed.svc:3454/ext/bc/abc/rpc after 60 s' }),
    );
    const body = await (await get('job_abc')).json();
    expect(body.error).toBe('no answer from the node service/ext/bc/abc/rpc after 60 s');
    expect(body.status).toBe('failed');
  });

  // Cloudflare in front of the site replaces a 502 or 504 with its own page, so the route answers 503 with JSON.
  it('answers 503 JSON when the service does not answer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockImplementation(async () => {
      throw new TypeError('fetch failed');
    });
    const res = await get('job_abc');
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: 'quick_l1_unreachable' });
  });

  it('answers 503 JSON, not 502, when the service answers with an HTML 502', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response('<html>Bad Gateway</html>', { status: 502 }));
    const res = await get('job_abc');
    expect(res.status).toBe(503);
    const body = await res.json();
    expect(body).toMatchObject({ code: 'quick_l1_error' });
    expect(body.error).toContain('HTTP 502');
  });

  it('passes a JSON error of the service through with its status', async () => {
    fetchMock.mockImplementation(async () => Response.json({ error: 'Job not found' }, { status: 404 }));
    const res = await get('job_abc');
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: 'Job not found' });
  });
});
