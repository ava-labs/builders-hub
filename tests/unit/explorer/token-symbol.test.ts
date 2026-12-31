import { describe, expect, it } from 'vitest';

import { declaredSymbol, type TokenMap } from '@/lib/token-list';

const listed: TokenMap = new Map([
  ['0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e', { symbol: 'USDC', name: 'USD Coin', decimals: 6, logoURI: null }],
  ['0xb31f66aa3c1e785363f0875a1b74e27b85fd66c7', { symbol: 'WAVAX', name: 'Wrapped AVAX', decimals: 18, logoURI: null }],
]);

describe('declaredSymbol', () => {
  it('keeps a plain symbol no listed token has', () => {
    expect(declaredSymbol('COQ', listed, 'AVAX')).toBe('COQ');
    expect(declaredSymbol('BTC.b', listed, 'AVAX')).toBe('BTC.b');
  });

  it("refuses a listed token's symbol in any case, and the chain's coin", () => {
    expect(declaredSymbol('USDC', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('usdc', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('WAVAX', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('avax', listed, 'AVAX')).toBeNull();
  });

  it("refuses a site's name, a figure and a dollar sign, and keeps a bridge suffix", () => {
    for (const trick of ['vtxtoken.com', '24DROP.NET', 'Opendao.is', 'x.com_claim', 'claim.com-', '1.1.1.1', '$', 'USD', 'US$', '$5000', '5000USD'])
      expect(declaredSymbol(trick, listed, 'AVAX'), trick).toBeNull();
    expect(declaredSymbol('WETH.e', listed, 'AVAX')).toBe('WETH.e');
    expect(declaredSymbol('$BLS', listed, 'AVAX')).toBe('$BLS');
  });

  it('refuses a symbol that only looks like a listed one or the coin', () => {
    for (const trick of ['USDC.', 'USDC_', '$USDC', 'USD.C', 'U5DC', 'USDC.e', 'VVAVAX', '$AVAX', 'AVAX.e']) expect(declaredSymbol(trick, listed, 'AVAX'), trick).toBeNull();
  });

  it('refuses the on-chain name of a bridged token that the list has under another symbol', () => {
    const bridged: TokenMap = new Map([['USDTE', 'Avalanche Bridged USDT'], ['WETH', 'Avalanche Bridged WETH']].map(([symbol, name], i) => [`0x${i}`, { symbol, name, decimals: 18, logoURI: null }]));
    for (const name of ['USDT.e', 'WETH.e']) expect(declaredSymbol(name, bridged, 'AVAX'), name).toBeNull();
  });

  it('refuses spam: a link, spaces, lookalike letters, a long text, nothing', () => {
    expect(declaredSymbol('claim at x.com/free', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('USD C', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('\uff35\uff33\uff24\uff23', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('ABCDEFGHIJKLMNOPQ', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol('', listed, 'AVAX')).toBeNull();
    expect(declaredSymbol(undefined, listed, 'AVAX')).toBeNull();
  });
});
