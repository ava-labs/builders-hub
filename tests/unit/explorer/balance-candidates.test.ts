import { describe, expect, it } from 'vitest';

import { balanceCandidates, type TokenInfo } from '@/lib/token-list';

const addr = (n: number) => `0x${n.toString(16).padStart(40, '0')}`;
const token = (symbol: string): TokenInfo => ({ symbol, name: symbol, decimals: 18, logoURI: null });
const listed = new Map([
  [addr(0xa), token('WAVAX')],
  [addr(0xb), token('MADEUP')],
  [addr(0xc), token('OTHER')],
]);

describe('balanceCandidates', () => {
  it('asks about the majors and the listed tokens an address has moved, each once', () => {
    const moved = [addr(0xb), addr(0xb).toUpperCase().replace('0X', '0x'), addr(0xa)];
    expect(balanceCandidates(listed, moved).sort()).toEqual([addr(0xa), addr(0xb)]);
  });

  it('leaves out a token that is not on the list', () => {
    expect(balanceCandidates(listed, [addr(0xd)])).toEqual([addr(0xa)]);
  });

  it('asks about nothing on a chain with no list', () => {
    expect(balanceCandidates(new Map(), [addr(0xb)])).toEqual([]);
  });
});
