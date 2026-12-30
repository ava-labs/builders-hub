import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, type Hex } from 'viem';

import { multicall3 } from '@/lib/explorer-rpc';

/* An address can have touched more listed tokens than one body holds. The RPC proxy
   refuses a body over 64 KB (MAX_BODY in app/api/rpc/[chainId]/route.ts). */
const PROXY_MAX_BODY = 64 * 1024;

afterEach(() => vi.unstubAllGlobals());

const calls = Array.from({ length: 651 }, (_, i) => ({ to: `0x${(i + 1).toString(16).padStart(40, '0')}`, data: `0x70a08231${'0'.repeat(64)}` }));

/** answers each inner call with its own target, so the order can be checked */
const node = async (_url: string, init: RequestInit) => {
  const body = JSON.parse(init.body as string);
  const { args } = decodeFunctionData({ abi: multicall3Abi, data: body.params[0].data as Hex });
  const result = encodeFunctionResult({
    abi: multicall3Abi,
    functionName: 'aggregate3',
    result: (args![0] as { target: Hex }[]).map((c) => ({ success: true, returnData: c.target })),
  });
  return Response.json({ jsonrpc: '2.0', id: body.id, result });
};

describe('multicall3', () => {
  it('keeps every request under the proxy cap and the results in order', async () => {
    const fetchMock = vi.fn(node);
    vi.stubGlobal('fetch', fetchMock);
    const out = await multicall3('/api/rpc/43114', calls, new AbortController().signal);
    expect(fetchMock).toHaveBeenCalledTimes(7);
    for (const [, init] of fetchMock.mock.calls) expect((init.body as string).length).toBeLessThan(PROXY_MAX_BODY);
    expect(out.map((o) => o?.toLowerCase())).toEqual(calls.map((c) => c.to));
  });

  it('throws when a chunk fails, so the caller can ask again', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 502 })));
    await expect(multicall3('/api/rpc/43114', calls.slice(0, 1), new AbortController().signal)).rejects.toThrow('HTTP 502');
  });
});
