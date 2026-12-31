import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeFunctionData, encodeFunctionResult, multicall3Abi, type Hex } from 'viem';

import { callsPerRequest, multicall3 } from '@/lib/explorer-rpc';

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

  /** a node whose answer to any request that holds a call to one of `bad` is `message` */
  const failing = (bad: string[], message: string) => async (url: string, init: RequestInit) => {
    const { args } = decodeFunctionData({ abi: multicall3Abi, data: JSON.parse(init.body as string).params[0].data as Hex });
    const hit = (args![0] as { target: Hex }[]).some((c) => bad.includes(c.target.toLowerCase()));
    return hit ? Response.json({ jsonrpc: '2.0', id: 0, error: { code: -32000, message } }) : node(url, init);
  };

  it('finds the contract that burns all the gas, and answers for every other', async () => {
    const bad = calls[37].to;
    const fetchMock = vi.fn(failing([bad], 'out of gas'));
    vi.stubGlobal('fetch', fetchMock);
    const out = await multicall3('/api/rpc/43114', calls.slice(0, 100), new AbortController().signal);
    expect(out.flatMap((o, i) => (o === null ? [calls[i].to] : []))).toEqual([bad]);
    expect(fetchMock.mock.calls.length).toBeLessThan(20);
  });

  it('limits the gas of a request, and so the size of its answer', async () => {
    const fetchMock = vi.fn(node);
    vi.stubGlobal('fetch', fetchMock);
    await multicall3('/api/rpc/43114', calls.slice(0, 10), new AbortController().signal);
    expect(Number(JSON.parse(fetchMock.mock.calls[0][1].body as string).params[0].gas)).toBe(3_500_000);
  });

  it('gives up on a set of such contracts after a few requests', async () => {
    const fetchMock = vi.fn(failing(calls.map((c) => c.to), 'out of gas'));
    vi.stubGlobal('fetch', fetchMock);
    const out = await multicall3('/api/rpc/43114', calls.slice(0, 100), new AbortController().signal);
    expect(out.filter((o) => o != null)).toEqual([]);
    expect(fetchMock.mock.calls.length).toBeLessThan(50);
  });

  it('never reports a call as reverted when a bad contract beside it is what failed', async () => {
    const bad = calls.filter((_, i) => i % 6 === 0).map((c) => c.to);
    vi.stubGlobal('fetch', vi.fn(failing(bad, 'out of gas')));
    const out = await multicall3('/api/rpc/43114', calls.slice(0, 100), new AbortController().signal);
    const honest = out.filter((_, i) => i % 6 !== 0);
    expect(honest).not.toContain(null);
    expect(honest).toContain(undefined);
  });

  it("throws, and does not split, when the failure is the node's own", async () => {
    for (const message of ['header not found', 'execution aborted (timeout = 5s)']) {
      const fetchMock = vi.fn(failing([calls[0].to], message));
      vi.stubGlobal('fetch', fetchMock);
      await expect(multicall3('/api/rpc/43114', calls.slice(0, 100), new AbortController().signal), message).rejects.toThrow('multicall failed');
      expect(fetchMock, message).toHaveBeenCalledTimes(1);
    }
  });
});

describe('callsPerRequest', () => {
  it('fills a request on the C-Chain, and keeps to what the public RPC of an L1 takes', () => {
    expect(callsPerRequest('/api/rpc/43114')).toBe(100);
    expect(callsPerRequest('https://subnets.avax.network/beam/mainnet/rpc')).toBe(20);
  });
});
