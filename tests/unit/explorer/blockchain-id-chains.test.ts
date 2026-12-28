import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';

// Kite AI's catalog entry (constants/l1-chains.json) is keyed by its Avalanche
// blockchain ID, not by a number. ClickHouse, the stats API and Sourcify all
// know the chain by its EVM chain ID, 2366.
const KITE = '3USaEfTcoUhHxpKXvpAG916UKCUEyjrtkg2hBArBG3JyDP7my';
const KITE_EVM_ID = 2366;
const ADDRESS = '0x0000000000000000000000000000000000000001';

vi.mock('@/lib/explorer-clickhouse', () => ({
  getAccountsActivity: vi.fn(async () => null),
  getGasHistory: vi.fn(async () => []),
  getGasMarket: vi.fn(async () => null),
}));
vi.mock('@/lib/gas-target', () => ({ getGasTargets: vi.fn(async () => null) }));
vi.mock('@/lib/sourcify', () => ({
  getVerifiedContractResolvingProxies: vi.fn(async () => null),
  getContractSources: vi.fn(async () => null),
}));
vi.mock('@/lib/stats-api', () => ({ statsApi: vi.fn(async () => null) }));

import { getAccountsActivity, getGasHistory, getGasMarket } from '@/lib/explorer-clickhouse';
import { getGasTargets } from '@/lib/gas-target';
import { getContractSources, getVerifiedContractResolvingProxies } from '@/lib/sourcify';
import { statsApi } from '@/lib/stats-api';
import { GET as accountsGET } from '@/app/api/accounts/[chainId]/route';
import { GET as gasHistoryGET } from '@/app/api/gas-history/[chainId]/route';
import { GET as gasMarketGET } from '@/app/api/gas-market/[chainId]/route';
import { GET as gasTargetGET } from '@/app/api/gas-target/[chainId]/route';
import { GET as contractGET } from '@/app/api/sourcify/[chainId]/[address]/route';
import { GET as sourcesGET } from '@/app/api/sourcify/[chainId]/[address]/sources/route';
import { fetchIcmFeedFromStats } from '@/lib/icm-chain-feed.stats';
import { getICMFlowData, icmDaysOf } from '@/lib/icm-clickhouse';
import { toStatsChainId } from '@/lib/dedicated-stats';

// The mainnet C-Chain's blockchain ID in hex (2q9e4r6Mu3U68nU1fYjgbR6JvwrRx36CohpAX5UQxse55x1Q5), the form the
// stats API names a message's source chain in.
const C_CHAIN_HEX = '0427D4B22A2A78BCDDD456742CAF91B56BADBFF985EE19AEF14573E7343FD652';

const get = (path: string) => new NextRequest(`http://localhost${path}`);
const chain = (chainId: string) => ({ params: Promise.resolve({ chainId }) });
const contract = (chainId: string) => ({ params: Promise.resolve({ chainId, address: ADDRESS }) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('explorer data routes for a chain keyed by its blockchain ID', () => {
  const cases: { name: string; call: () => Promise<Response>; read: unknown; args: unknown[] }[] = [
    {
      name: 'accounts',
      call: () => accountsGET(get(`/api/accounts/${KITE}?range=7`), chain(KITE)),
      read: getAccountsActivity,
      args: [KITE_EVM_ID, 7],
    },
    {
      name: 'gas history',
      call: () => gasHistoryGET(get(`/api/gas-history/${KITE}?days=30`), chain(KITE)),
      read: getGasHistory,
      args: [KITE_EVM_ID, 30],
    },
    {
      name: 'gas market',
      call: () => gasMarketGET(get(`/api/gas-market/${KITE}?range=7`), chain(KITE)),
      read: getGasMarket,
      args: [KITE_EVM_ID, 7],
    },
    {
      name: 'gas target',
      call: () => gasTargetGET(get(`/api/gas-target/${KITE}?days=30`), chain(KITE)),
      read: getGasTargets,
      args: [KITE_EVM_ID, 30],
    },
    {
      name: 'contract verification',
      call: () => contractGET(get(`/api/sourcify/${KITE}/${ADDRESS}`), contract(KITE)),
      read: getVerifiedContractResolvingProxies,
      args: [KITE_EVM_ID, ADDRESS],
    },
    {
      name: 'contract sources',
      call: () => sourcesGET(get(`/api/sourcify/${KITE}/${ADDRESS}/sources`), contract(KITE)),
      read: getContractSources,
      args: [KITE_EVM_ID, ADDRESS],
    },
  ];

  it.each(cases)('$name reads the chain by its EVM chain ID', async ({ call, read, args }) => {
    const res = await call();
    expect(res.status).not.toBe(400);
    expect(read).toHaveBeenCalledWith(...args);
  });

  it('still rejects an ID that maps to no EVM chain', async () => {
    const res = await accountsGET(get('/api/accounts/not-a-chain'), chain('not-a-chain'));
    expect(res.status).toBe(400);
    expect(getAccountsActivity).not.toHaveBeenCalled();
  });
});

describe('ICM for a chain keyed by its blockchain ID', () => {
  it('counts the messages the index holds under its EVM chain ID', () => {
    const day = '2026-12-01';
    const series = icmDaysOf(
      [
        { chain_id: KITE_EVM_ID, day, incoming_count: 3 },
        { chain_id: 43114, day, incoming_count: 5 },
      ],
      [{ chain_id: KITE_EVM_ID, day, outgoing_count: 2 }],
      KITE,
      0,
    );
    expect(series).toEqual([
      { timestamp: 1796083200, date: day, messageCount: 3, incomingCount: 3, outgoingCount: 2 },
    ]);
  });

  it('asks the stats API for its message feed by its EVM chain ID', async () => {
    await fetchIcmFeedFromStats({ chainId: KITE, limit: 5 });
    expect(statsApi).toHaveBeenCalledWith(`/icm-api/chain/${KITE_EVM_ID}/messages?limit=5`);
  });

  it('names it as the receiving end of a flow, which the index gives by its EVM chain ID', async () => {
    vi.mocked(statsApi).mockResolvedValueOnce({
      flows: [{ destChainId: KITE_EVM_ID, sourceBlockchainHex: C_CHAIN_HEX, messageCount: 7 }],
    });
    const flows = await getICMFlowData(30);
    expect(flows.map((f) => [f.sourceChainId, f.targetChainId, f.messageCount])).toEqual([['43114', KITE, 7]]);
  });
});

describe('toStatsChainId', () => {
  it.each(['constructor', '__proto__', 'toString'])(
    'gives back %s unchanged, though it names an Object.prototype member',
    (id) => {
      expect(toStatsChainId(id)).toBe(id);
    },
  );
});
