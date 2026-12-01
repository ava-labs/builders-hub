import { describe, expect, it, vi, beforeEach } from 'vitest';

const { txMocks } = vi.hoisted(() => ({
  txMocks: {
    count: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
  },
}));

vi.mock('@/prisma/prisma', () => ({
  prisma: {
    $transaction: async (fn: (tx: unknown) => unknown) =>
      fn({
        // The reservation takes a transaction-scoped advisory lock before
        // reading counts, so the double needs $executeRaw. No assertion here
        // changes — only the mock gained the method the code now calls.
        $executeRaw: async () => 1,
        faucetClaim: {
          count: txMocks.count,
          findFirst: txMocks.findFirst,
          findMany: txMocks.findMany,
          create: txMocks.create,
        },
        user: { findUnique: txMocks.findUnique },
      }),
  },
}));

import { checkAndReserveFaucetClaim } from '@/lib/faucet/rateLimit';

beforeEach(() => {
  Object.values(txMocks).forEach((m) => m.mockReset());
  txMocks.findMany.mockResolvedValue([]);
});

describe('checkAndReserveFaucetClaim — devnet + coupon', () => {
  it('reserves a devnet claim tagged with the coupon id', async () => {
    txMocks.count.mockResolvedValue(0); // under per-user and per-address limits
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });
    txMocks.create.mockResolvedValue({ id: 'claim-1' });

    const result = await checkAndReserveFaucetClaim(
      'user-1',
      'devnet',
      '0xAbCdEf',
      '2005',
      '43117',
      'coupon-1',
    );

    expect(result.allowed).toBe(true);
    expect(result.claimId).toBe('claim-1');
    expect(txMocks.create).toHaveBeenCalledWith({
      data: {
        user_id: 'user-1',
        faucet_type: 'devnet',
        chain_id: '43117',
        destination_address: '0xabcdef', // normalized to lowercase
        amount: '2005',
        tx_hash: null,
        coupon_id: 'coupon-1',
      },
    });
  });

  it('stores null coupon_id when none is supplied', async () => {
    txMocks.count.mockResolvedValue(0);
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });
    txMocks.create.mockResolvedValue({ id: 'claim-2' });

    await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '3', '43113');

    expect(txMocks.create).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ coupon_id: null }) }),
    );
  });

  it('blocks (and does not create a claim) when the per-user daily limit is reached', async () => {
    txMocks.count.mockResolvedValueOnce(1); // user already claimed in window
    txMocks.findFirst.mockResolvedValue({ created_at: new Date() });

    const result = await checkAndReserveFaucetClaim(
      'user-1',
      'devnet',
      '0xAbCdEf',
      '2005',
      '43117',
      'coupon-1',
    );

    expect(result.allowed).toBe(false);
    expect(txMocks.create).not.toHaveBeenCalled();
  });
});

describe('checkAndReserveFaucetClaim — daily cap', () => {
  it('refuses a claim that would pass the daily cap', async () => {
    txMocks.count.mockResolvedValue(0);
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });
    txMocks.findMany.mockResolvedValue(Array.from({ length: 200 }, () => ({ amount: '0.5' })));

    const result = await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '0.5', '43113');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/daily limit/);
    expect(txMocks.create).not.toHaveBeenCalled();
  });

  it('caps Fuji at 40 AVAX', async () => {
    txMocks.count.mockResolvedValue(0);
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });
    txMocks.findMany.mockResolvedValue(Array.from({ length: 80 }, () => ({ amount: '0.5' })));

    const result = await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '0.5', '43113');

    expect(result.allowed).toBe(false);
  });

  it('caps an L1 at 250 tokens', async () => {
    txMocks.count.mockResolvedValue(0);
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });
    txMocks.findMany.mockResolvedValue(Array.from({ length: 124 }, () => ({ amount: '2' })));
    txMocks.create.mockResolvedValue({ id: 'claim-5' });

    expect((await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '2', '173750')).allowed).toBe(true);

    txMocks.findMany.mockResolvedValue(Array.from({ length: 125 }, () => ({ amount: '2' })));
    expect((await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '2', '173750')).allowed).toBe(false);
  });

  it('pauses a faucet when its cap env var is 0', async () => {
    vi.stubEnv('FAUCET_DAILY_CAP_EVM_43113', '0');
    txMocks.count.mockResolvedValue(0);
    txMocks.findUnique.mockResolvedValue({ id: 'user-1' });

    const result = await checkAndReserveFaucetClaim('user-1', 'evm', '0xAbC', '0.5', '43113');

    expect(result.allowed).toBe(false);
    expect(result.reason).toMatch(/daily limit/);
    vi.unstubAllEnvs();
  });
});
