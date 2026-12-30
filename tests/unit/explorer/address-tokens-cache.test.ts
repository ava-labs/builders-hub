import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

import { GET } from '@/app/api/evm/[chainId]/[...path]/route';

/* The list of tokens an address has moved costs ClickHouse a read of the address's whole history, and the page
   of a busy address asks for it on each view. So the CDN keeps it for minutes, while the address's other reads stay fresh. */

const ADDRESS = `0x${'cd'.repeat(20)}`;

const cacheControl = async (resource: string, status = 200) => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
  const path = ['address', ADDRESS, ...(resource ? [resource] : [])];
  const res = await GET(new NextRequest(`http://localhost/api/evm/43114/${path.join('/')}`, { headers: { 'x-soft-status': '1' } }), {
    params: Promise.resolve({ chainId: '43114', path }),
  });
  return res.headers.get('cache-control');
};

afterEach(() => vi.unstubAllGlobals());

describe('the proxy cache for the tokens of an address', () => {
  it('keeps the list at the CDN for ten minutes', async () => {
    expect(await cacheControl('tokens')).toContain('s-maxage=600');
  });

  it("does not keep the address's other reads that long", async () => {
    for (const resource of ['', 'txs', 'transfers']) expect(await cacheControl(resource), resource || 'summary').toContain('s-maxage=1');
  });

  it('never keeps a failed answer: a busy ClickHouse is asked again on the next view', async () => {
    for (const status of [500, 503, 504]) expect(await cacheControl('tokens', status), String(status)).toBe('no-store');
  });
});
