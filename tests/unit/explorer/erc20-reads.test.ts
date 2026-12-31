import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { decodeString, decodeUint, untilAnswered } from '@/components/explorer-v2/evm/useErc20';
import { rpcBatch } from '@/components/explorer-v2/evm/useHeadStream';
import { CALL_FAILED } from '@/lib/explorer-rpc';

describe('untilAnswered', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks again when a read fails, further apart each time, until it answers', async () => {
    const at: number[] = [];
    const start = Date.now();
    const read = vi.fn(async () => {
      at.push(Date.now() - start);
      if (at.length < 4) throw new Error('HTTP 502');
      return 'balances';
    });
    const answer = untilAnswered(read, new AbortController().signal);
    await vi.advanceTimersByTimeAsync(20_000);
    await expect(answer).resolves.toBe('balances');
    expect(at).toEqual([0, 2_000, 6_000, 14_000]);
  });

  it('stops when the page has moved on', async () => {
    const controller = new AbortController();
    const read = vi.fn(async () => Promise.reject(new Error('HTTP 502')));
    const answer = untilAnswered(read, controller.signal);
    const ended = expect(answer).rejects.toThrow('HTTP 502');
    await vi.advanceTimersByTimeAsync(1_000);
    controller.abort();
    await vi.advanceTimersByTimeAsync(600_000);
    await ended;
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('decodeUint', () => {
  const word = (n: number) => n.toString(16).padStart(64, '0');

  it('reads a uint256 and a short quantity', () => {
    expect(decodeUint(`0x${word(7)}`)).toBe(7n);
    expect(decodeUint('0x1bc16d674ec80000')).toBe(2n * 10n ** 18n);
  });

  it('reads only the first word: a contract can answer a balance with any bytes', () => {
    expect(decodeUint(`0x${word(7)}${'ff'.repeat(5_000)}`)).toBe(7n);
  });
});

describe('decodeString', () => {
  /** the return of a string getter, as a contract encodes it */
  const returned = (bytes: string) => `0x${'20'.padStart(64, '0')}${(bytes.length / 2).toString(16).padStart(64, '0')}${bytes}${'0'.repeat((64 - (bytes.length % 64)) % 64)}`;

  it('reads a symbol', () => {
    expect(decodeString(returned(Buffer.from('COQ').toString('hex')))).toBe('COQ');
  });

  it('reads no name past 256 bytes: trimming a long run of zero bytes takes Safari minutes', () => {
    expect(decodeString(returned(`${'00'.repeat(80_000)}41`))).toBeNull();
  });
});

describe('rpcBatch, told which errors are answers', () => {
  const ask = (message: string, answers?: RegExp) => {
    vi.stubGlobal('fetch', vi.fn(async () => Response.json([{ jsonrpc: '2.0', id: 0, result: '0x1' }, { jsonrpc: '2.0', id: 1, error: { code: -32000, message } }])));
    return rpcBatch<string>('https://l1.example/rpc', [{ method: 'eth_call', params: [] }, { method: 'eth_call', params: [] }], new AbortController().signal, answers);
  };
  afterEach(() => vi.unstubAllGlobals());

  it('reads an error that a contract caused as null', async () => {
    for (const message of ['execution reverted: no', 'out of gas', 'invalid opcode: INVALID', 'stack underflow (0 <=> 1)']) expect(await ask(message, CALL_FAILED), message).toEqual(['0x1', null]);
  });

  it("throws on the node's own error, so that the caller asks again", async () => {
    for (const message of ['request timed out', 'header not found', '']) await expect(ask(message, CALL_FAILED), message).rejects.toThrow();
  });

  it('reads every error as null for a caller that does not say', async () => {
    expect(await ask('request timed out')).toEqual(['0x1', null]);
  });
});
