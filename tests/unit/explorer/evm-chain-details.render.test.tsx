import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import l1ChainsData from '@/constants/l1-chains.json';
import { EvmChainDetails } from '@/components/explorer/EvmChainDetails';
import type { L1Chain } from '@/types/stats';

// Kite AI's catalog entry is keyed by its Avalanche blockchain ID; its EVM chain ID is 2366 (0x93e).
const KITE = '3USaEfTcoUhHxpKXvpAG916UKCUEyjrtkg2hBArBG3JyDP7my';

describe('EvmChainDetails', () => {
  it('shows the EVM chain ID of a chain the catalog keys by its blockchain ID', () => {
    const kite = (l1ChainsData as L1Chain[]).find((c) => c.chainId === KITE);
    if (!kite) throw new Error('Kite AI is missing from constants/l1-chains.json');

    const html = renderToStaticMarkup(createElement(EvmChainDetails, { catalog: kite }));

    expect(html).toContain('>2366<');
    expect(html).toContain('0x93e');
  });
});
